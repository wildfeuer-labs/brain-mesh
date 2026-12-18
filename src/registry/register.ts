import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { git, gitOk, pushFailure } from '../git.js';
import type { Host } from '../host/host.js';
import { CliError, ErrorCode, type Warning } from '../output.js';
import { SharedBrainManifestSchema } from '../schemas/brain.js';
import { RegistryEntrySchema, type RegistryEntry } from '../schemas/registry.js';
import { readMesh, readMounts } from '../workspace/mesh-edit.js';
import { assertGitIdentity, identityArgs } from '../workspace/repo.js';
import { loadRegistry } from './cache.js';

export interface RegisterData {
  id: string;
  status: 'opened' | 'pending' | 'registered';
  pr: { number: number | null; url: string } | null;
  entry: RegistryEntry;
}

const firstLine = (s: string) => s.trim().split('\n')[0]!.trim();

/** The branch name of origin's default branch in `dir`, from `origin/HEAD` or, when that is missing, from the remote. */
async function originDefault(dir: string, id: string): Promise<string> {
  const head = await git(dir, ['symbolic-ref', '--short', '-q', 'refs/remotes/origin/HEAD']);
  if (head.exitCode === 0 && head.stdout.trim() !== '') return head.stdout.trim().replace(/^origin\//, '');
  const r = await git(dir, ['ls-remote', '--symref', 'origin', 'HEAD'], { network: true });
  const m = /^ref: refs\/heads\/(\S+)\s+HEAD/m.exec(r.stdout);
  if (r.exitCode !== 0 || m === null) throw new CliError(ErrorCode.Git, `could not read the default branch of brains/${id}/'s origin: ${firstLine(r.stderr) || 'no HEAD'}`);
  return m[1]!;
}

/** The registry entry for the brain `id` as origin's `brain.yaml` describes it, or `E_NOT_A_BRAIN`. */
async function entryFromOrigin(root: string, id: string, url: string): Promise<RegistryEntry> {
  const dir = join(root, 'brains', id);
  const fetch = await git(dir, ['fetch', '-q', 'origin'], { network: true });
  if (fetch.exitCode !== 0) throw new CliError(ErrorCode.Git, `could not fetch ${url}: ${firstLine(fetch.stderr)}`);
  const base = await originDefault(dir, id);
  const shown = await git(dir, ['show', `origin/${base}:brain.yaml`]);
  if (shown.exitCode !== 0) throw new CliError(ErrorCode.NotABrain, `${url} has no brain.yaml on ${base}; push the brain first`);
  let raw: unknown;
  try {
    raw = parse(shown.stdout);
  } catch (err) {
    throw new CliError(ErrorCode.NotABrain, `brain.yaml on ${base} of ${url} is not valid YAML: ${firstLine(err instanceof Error ? err.message : String(err))}`);
  }
  const m = SharedBrainManifestSchema.safeParse(raw);
  if (!m.success) throw new CliError(ErrorCode.NotABrain, `brain.yaml on ${base} of ${url} is not a shared brain manifest: ${m.error.issues[0]?.message ?? 'invalid'}`);
  const repoName = url.replace(/\/+$/, '').replace(/\.git$/, '').split(/[/:]/).pop();
  if (m.data.id !== id || repoName !== id) {
    throw new CliError(ErrorCode.NotABrain, `the brain id (${m.data.id}), the mount id (${id}) and the repo name (${repoName}) must be the same to register it`);
  }
  const d = m.data;
  return RegistryEntrySchema.parse({
    id: d.id,
    name: d.name,
    url,
    description: d.description,
    ...(d.topics === undefined ? {} : { topics: d.topics }),
    owner: d.owner,
    ...(d.out_of_scope === undefined ? {} : { out_of_scope: d.out_of_scope }),
  });
}

const sameFields = (a: RegistryEntry, b: RegistryEntry) => JSON.stringify(a) === JSON.stringify(b);

/**
 * `register`: opens a pull request on the registry that adds (or with `update`, changes) the entry
 * of the mounted brain `id`, read from origin's `brain.yaml`. Every check runs before the push.
 */
export async function registerBrain(o: { root: string; id: string; update: boolean; host: Host }): Promise<{ data: RegisterData; text: string; warnings: Warning[] }> {
  const { root, id, host } = o;
  const warnings: Warning[] = [];
  const mount = (await readMounts(root)).find((m) => m.id === id);
  if (mount === undefined) throw new CliError(ErrorCode.UnknownBrain, `${id} is not a mounted brain; see brain-mesh mounts`);
  if (mount.url === undefined) throw new CliError(ErrorCode.UnknownBrain, `${id} is not published, so there is nothing to register; run brain-mesh brain publish ${id} <git-url> first`);
  const brainRepo = host.repoOf(mount.url);
  const url = brainRepo === null ? mount.url : host.cloneUrl(brainRepo);
  const entry = await entryFromOrigin(root, id, url);

  if (brainRepo === null) {
    warnings.push({ code: 'W_MAINTAINER_UNCHECKED', message: `${url} is not on a host brain-mesh knows, so whether you maintain it was not checked` });
  } else {
    const permission = await host.permission(brainRepo);
    if (permission !== 'admin' && permission !== 'maintain') {
      throw new CliError(ErrorCode.NotMaintainer, `registering ${id} needs admin or maintain rights on ${url} (you have ${permission}); ask a maintainer to register it`);
    }
  }

  const loaded = await loadRegistry(root);
  warnings.push(...loaded.warnings);
  const existing = loaded.entries.find((e) => e.id === id);
  if (existing !== undefined && existing.url !== entry.url) {
    throw new CliError(ErrorCode.IdTaken, `the id ${id} is registered with another url (${existing.url}); pick another id for this brain`);
  }
  if (existing === undefined && o.update) throw new CliError(ErrorCode.NotRegistered, `${id} is not registered in ${loaded.url}; run register ${id} without --update`);
  if (existing !== undefined && sameFields(existing, entry)) {
    return { data: { id, status: 'registered', pr: null, entry }, text: `${id} is already registered in ${loaded.url}.`, warnings };
  }
  if (existing !== undefined && !o.update) {
    throw new CliError(ErrorCode.Usage, `${id} is registered with other fields than its brain.yaml; run register ${id} --update to change the entry`);
  }

  const registryRepo = host.repoOf(loaded.url);
  if (registryRepo === null) {
    throw new CliError(ErrorCode.NotSupported, `the registry ${loaded.url} is not on github.com; pull requests can only be opened there`);
  }
  const verb = existing === undefined ? 'register' : 'update';
  const branch = `mesh/${(await readMesh(root)).user}/${verb}-${id}`;
  const cloneUrl = host.cloneUrl(registryRepo);

  const remote = await git(root, ['ls-remote', '--heads', cloneUrl, branch], { network: true });
  if (remote.exitCode !== 0) throw new CliError(ErrorCode.Git, `could not read ${cloneUrl}: ${firstLine(remote.stderr)}`);
  if (remote.stdout.trim() !== '') {
    const pr = await host.findPullRequest(registryRepo, branch);
    const text = pr === null ? `${branch} is already pushed to ${cloneUrl}; no open pull request was found.` : `${id} already has an open pull request: ${pr}`;
    return { data: { id, status: 'pending', pr: pr === null ? null : { number: null, url: pr }, entry }, text, warnings };
  }

  await assertGitIdentity(root);
  const identity = await identityArgs(root);
  const message = `${existing === undefined ? 'Register' : 'Update'} ${id}`;
  const dir = await mkdtemp(join(tmpdir(), 'brain-mesh-register-'));
  try {
    await gitOk(dir, ['clone', '-q', cloneUrl, 'registry'], { network: true });
    const work = join(dir, 'registry');
    const base = await originDefault(work, id);
    await gitOk(work, ['switch', '-q', '-c', branch]);
    await mkdir(join(work, 'brains'), { recursive: true });
    await writeFile(join(work, 'brains', `${id}.yaml`), stringify(entry), 'utf8');
    await gitOk(work, ['add', '--', `brains/${id}.yaml`]);
    await gitOk(work, [...identity, '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', message]);
    const push = await git(work, ['push', '-q', 'origin', branch], { network: true });
    if (push.exitCode !== 0) throw new CliError(ErrorCode.Git, `the push of ${branch} to ${cloneUrl} failed: ${pushFailure(push.stderr)}`);
    const body = `${entry.description}\n\nOwner: ${entry.owner}`;
    let pr: { number: number; url: string };
    try {
      pr = await host.createPullRequest({ repo: registryRepo, head: branch, base, title: message, body });
    } catch (err) {
      const why = err instanceof Error ? firstLine(err.message) : String(err);
      const code = err instanceof CliError ? err.code : ErrorCode.PrCreate;
      throw new CliError(code, `${why}; ${branch} is pushed, so open the pull request at https://github.com/${registryRepo.owner}/${registryRepo.name}/compare/${base}...${branch}`);
    }
    return { data: { id, status: 'opened', pr, entry }, text: `Opened ${pr.url} to ${verb} ${id} in ${loaded.url}.`, warnings };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
