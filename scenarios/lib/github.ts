import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Exec } from './claude.js';

const ORG = 'wildfeuer-labs';
const NOT_FOUND = /not found|HTTP 404|Could not resolve/i;
const SCRATCH = /^(brain-sandbox|brain-registry(-private)?|brain-dogfood|brain-linked|ai-workspace-mounts)-\d{8}-\d{4}$/;

export function scratchNames(stamp: string, login: string) {
  return {
    sandbox: `${ORG}/brain-sandbox-${stamp}`,
    registry: `${ORG}/brain-registry-${stamp}`,
    registryPrivate: `${ORG}/brain-registry-private-${stamp}`,
    dogfood: `${ORG}/brain-dogfood-${stamp}`,
    linked: `${ORG}/brain-linked-${stamp}`,
    mounts: `${login}/ai-workspace-mounts-${stamp}`,
  };
}

export class Ledger {
  private closed = false;

  constructor(private readonly file: string) {}

  /** No repo may be added from now on: cleanup is about to read the list. */
  close(): void {
    this.closed = true;
  }

  async list(): Promise<string[]> {
    try {
      const data = JSON.parse(await readFile(this.file, 'utf8')) as { repos?: string[] };
      return data.repos ?? [];
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
  }

  /** Records `fullName` before it is created; throws once the ledger is closed, so nothing is created after cleanup read it. */
  async add(fullName: string): Promise<void> {
    if (this.closed) throw new Error(`run is stopping: ${fullName} not created`);
    const repos = await this.list();
    if (!repos.includes(fullName)) repos.push(fullName);
    await mkdir(dirname(this.file), { recursive: true });
    await writeFile(this.file, JSON.stringify({ repos }, null, 2) + '\n');
    // closed while writing: cleanup may have read the list already, so do not create; the entry stays for --cleanup
    if (this.closed) throw new Error(`run is stopping: ${fullName} not created`);
  }
}

export async function createScratchRepo(
  exec: Exec,
  ledger: Ledger,
  fullName: string,
  visibility: 'public' | 'private',
): Promise<void> {
  await ledger.add(fullName);
  const r = await exec('gh', ['repo', 'create', fullName, `--${visibility}`]);
  if (r.code !== 0) throw new Error(`gh repo create ${fullName} failed: ${r.stderr.trim()}`);
}

export async function grantTeam(exec: Exec, repo: string, team = `${ORG}/brain-sandbox-writers`): Promise<void> {
  const [org, slug] = team.split('/');
  const r = await exec('gh', ['api', '-X', 'PUT', `orgs/${org}/teams/${slug}/repos/${repo}`, '-f', 'permission=push']);
  if (r.code !== 0) throw new Error(`granting ${team} on ${repo} failed: ${r.stderr.trim()}`);
}

export async function resetPrs(exec: Exec, repo: string): Promise<void> {
  const problems: string[] = [];
  const list = await exec('gh', ['pr', 'list', '--repo', repo, '--state', 'open', '--json', 'number']);
  if (list.code !== 0) throw new Error(`gh pr list ${repo} failed: ${list.stderr.trim()}`);
  for (const pr of JSON.parse(list.stdout || '[]') as { number: number }[]) {
    const r = await exec('gh', ['pr', 'close', String(pr.number), '--repo', repo, '--delete-branch']);
    if (r.code !== 0) problems.push(`close #${pr.number}: ${r.stderr.trim()}`);
  }
  const refs = await exec('gh', ['api', `repos/${repo}/git/matching-refs/heads/mesh/`]);
  if (refs.code !== 0 && !/empty|HTTP 409|HTTP 404|Not Found/i.test(refs.stderr)) {
    throw new Error(`listing mesh branches of ${repo} failed: ${refs.stderr.trim()}`);
  }
  if (refs.code === 0) {
    for (const { ref } of JSON.parse(refs.stdout || '[]') as { ref: string }[]) {
      const r = await exec('gh', ['api', '-X', 'DELETE', `repos/${repo}/git/refs/${ref.replace(/^refs\//, '')}`]);
      if (r.code !== 0) problems.push(`delete ${ref}: ${r.stderr.trim()}`);
    }
  }
  if (problems.length) throw new Error(`resetPrs ${repo} failed: ${problems.join('; ')}`);
}

export async function cleanup(
  exec: Exec,
  ledger: Ledger,
): Promise<{ deleted: string[]; failed: { repo: string; error: string }[] }> {
  const deleted: string[] = [];
  const failed: { repo: string; error: string }[] = [];
  for (const repo of await ledger.list()) {
    try {
      const r = await exec('gh', ['repo', 'delete', repo, '--yes']);
      if (r.code === 0 || NOT_FOUND.test(r.stderr)) deleted.push(repo);
      else failed.push({ repo, error: r.stderr.trim() || `exit ${r.code}` });
    } catch (e) {
      failed.push({ repo, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { deleted, failed };
}

/**
 * The end of a run's scratch repos, for both `finally` and SIGINT: deletes every ledger repo, or with `keep`
 * prints a `gh repo delete <r> --yes` line per repo instead. The returned function runs once; a second call
 * (SIGINT during the final cleanup) waits for the first. `kept` lists repos left behind (failed deletes noted).
 * It closes the ledger before reading it, so a repo the still-running loop would add afterwards is refused.
 */
export function finishRepos(
  exec: Exec,
  ledger: Ledger,
  keep: boolean,
  out: (line: string) => void,
): () => Promise<{ deleted: string[]; kept: string[] }> {
  let done: Promise<{ deleted: string[]; kept: string[] }> | undefined;
  const finish = async () => {
    ledger.close();
    if (keep) {
      const kept = await ledger.list();
      if (kept.length) out('--keep: delete the scratch repos yourself:');
      for (const repo of kept) out(`  gh repo delete ${repo} --yes`);
      return { deleted: [], kept };
    }
    const r = await cleanup(exec, ledger);
    for (const f of r.failed) out(`could not delete ${f.repo}: ${f.error}`);
    return { deleted: r.deleted, kept: r.failed.map((f) => `${f.repo} (delete failed: ${f.error})`) };
  };
  return () => (done ??= finish());
}

export async function leftovers(exec: Exec, login: string, currentStamp: string): Promise<string[]> {
  const found: string[] = [];
  for (const owner of [ORG, login]) {
    const r = await exec('gh', ['repo', 'list', owner, '--limit', '1000', '--json', 'name']);
    if (r.code !== 0) continue;
    for (const { name } of JSON.parse(r.stdout || '[]') as { name: string }[]) {
      if (SCRATCH.test(name) && !name.endsWith(`-${currentStamp}`)) found.push(`${owner}/${name}`);
    }
  }
  return found;
}

export function onInterrupt(
  cleanupFn: () => Promise<unknown>,
  proc: Pick<NodeJS.Process, 'once' | 'exit'> = process,
): void {
  proc.once('SIGINT', async () => {
    try {
      await cleanupFn();
    } catch (e) {
      process.stderr.write(`cleanup on SIGINT failed: ${e instanceof Error ? e.message : String(e)}\n`);
    }
    proc.exit(130);
  });
}
