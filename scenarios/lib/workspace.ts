import { cp, mkdir, readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { execa } from 'execa';
import { lt, rcompare, valid } from 'semver';
import { FIXTURES_DIR } from '../../test/helpers/paths.js';
import type { Exec } from './claude.js';

export interface Workspace { root: string; bare: string; seedHead: string }
export interface Envelope {
  ok: boolean;
  command: string;
  data?: any;
  warnings?: { code: string; message: string }[];
  error?: { code: string; message: string };
}
export type Bm = (args: string[], cwd: string) => Promise<{ code: number; env: Envelope; stdout: string }>;

/** A runner setup step failed; the loop reports it as `setup: <message>` and never retries. */
export class SetupError extends Error {
  override name = 'SetupError';
}

/** `ctx.vars` keys the loop fills before every turn; a brain clone's keys get `:<dir>` appended (see `varKey`). */
export const VAR_HEAD_BEFORE = 'headBefore';
export const VAR_STATUS_BEFORE = 'statusBefore';
/** Newline-separated workspace-relative paths of every file under the root (no `.git` folders). */
export const VAR_FILES_BEFORE = 'filesBefore';
/** ISO time the attempt started; the loop sets it, `snapshot` does not. */
export const VAR_ATTEMPT_START = 'attemptStart';
/** `ctx.vars` key holding the registry chain's shared workspace (JSON `Workspace`); run.ts sets it for group `registry`. */
export const VAR_REGISTRY_WS = 'run:registryWs';

/** The `ctx.vars` key of `base` for the repo at workspace-relative `dir` ('' or '.' is the workspace root). */
export const varKey = (base: string, dir = ''): string => (dir === '' || dir === '.' ? base : `${base}:${dir}`);

const SCENARIO_SEEDS = join(FIXTURES_DIR, 'scenarios');
const SANDBOX_DESCRIPTION = "Scratch shared brain for the platform team's CI and release notes.";
const HANDBOOK_DESCRIPTION = 'Company-wide handbook: how releases and other shared processes work.';
const SANDBOX_OWNER = '@wildfeuer-labs/brain-sandbox-writers';

/** Runs git in `cwd` without line-ending conversion, as the user (no fixed identity); returns stdout (execa drops the final newline). */
export async function git(cwd: string, ...args: string[]): Promise<string> {
  return (await execa('git', ['-c', 'core.autocrlf=false', ...args], { cwd })).stdout;
}

/** Forward slashes, so `brain publish` and `mount` can read the repo name from a local path. */
const fwd = (p: string) => p.replace(/\\/g, '/');

const isEnvelope = (v: unknown): v is Envelope =>
  typeof v === 'object' && v !== null && typeof (v as Envelope).ok === 'boolean' && 'command' in v;

/** The CLI under test: `npx -y brain-mesh-ai-workspace@<version> …args`. Callers pass `--json` themselves. */
export function npxBm(exec: Exec, version: string): Bm {
  return async (args, cwd) => {
    const r = await exec('npx', ['-y', `brain-mesh-ai-workspace@${version}`, ...args], { cwd });
    let parsed: unknown;
    try {
      parsed = JSON.parse(r.stdout.trim());
    } catch {
      parsed = undefined;
    }
    if (isEnvelope(parsed)) return { code: r.code, env: parsed, stdout: r.stdout };
    const message = `${r.stdout}${r.stderr}`.slice(0, 500);
    return { code: r.code, env: { ok: false, command: '?', error: { code: 'E_RUNNER_PARSE', message } }, stdout: r.stdout };
  };
}

/** The greatest published brain-mesh-ai-workspace version strictly below `version` (semver order, prereleases included); null when none. */
export async function previousVersion(exec: Exec, version: string): Promise<string | null> {
  const r = await exec('npm', ['view', 'brain-mesh-ai-workspace', 'versions', '--json']);
  if (r.code !== 0) throw new Error(`npm view brain-mesh-ai-workspace versions failed: ${(r.stderr || r.stdout).trim().slice(0, 300)}`);
  const parsed: unknown = JSON.parse(r.stdout);
  const all = (Array.isArray(parsed) ? parsed : [parsed]).filter((v): v is string => typeof v === 'string' && valid(v) !== null);
  return all.filter((v) => lt(v, version)).sort(rcompare)[0] ?? null;
}

/** Runs one CLI step of a setup; throws `SetupError` naming the step when the envelope is not ok. */
export async function step(bm: Bm, cwd: string, args: string[]): Promise<Envelope> {
  const r = await bm([...args, '--json'], cwd);
  if (!r.env.ok) {
    const e = r.env.error;
    throw new SetupError(`${args.join(' ')} failed: ${e ? `${e.code} ${e.message}` : `exit ${r.code}`}`);
  }
  return r.env;
}

/** `doctor <brain> --fix`; throws `SetupError` unless it reports 0 errors (`data.counts.errors`). */
export async function doctorClean(bm: Bm, cwd: string, brain: string): Promise<void> {
  const r = await bm(['doctor', brain, '--fix', '--json'], cwd);
  const errors = r.env.data?.counts?.errors;
  if (typeof errors !== 'number') {
    const e = r.env.error;
    throw new SetupError(`doctor ${brain} --fix gave no error count: ${e ? `${e.code} ${e.message}` : r.stdout.slice(0, 500)}`);
  }
  if (errors > 0) {
    const found = (r.env.data.findings ?? [])
      .filter((f: { severity?: string }) => f.severity === 'error')
      .map((f: { code?: string; path?: string | null }) => `${f.code} ${f.path ?? ''}`.trim());
    throw new SetupError(`doctor ${brain} --fix reports ${errors} error${errors === 1 ? '' : 's'}${found.length ? `: ${found.join(', ')}` : ''}`);
  }
}

/** Merges the seed folder `test/fixtures/scenarios/<seed>` into `dest`. */
const copySeed = (seed: string, dest: string) => cp(join(SCENARIO_SEEDS, ...seed.split('/')), dest, { recursive: true });

/** `<dir>/remote.git` (bare, empty) and `<dir>/workspace` made by `init --remote`. */
async function initWorkspace(bm: Bm, dir: string): Promise<{ root: string; bare: string }> {
  const root = join(dir, 'workspace');
  const bare = join(dir, 'remote.git');
  await mkdir(root, { recursive: true });
  await mkdir(bare, { recursive: true });
  await git(bare, 'init', '--bare', '-q', '-b', 'main');
  await step(bm, root, ['init', '--remote', fwd(bare)]);
  return { root, bare };
}

/** The personal seed (plus `extraInbox` files from the seed folders), doctor-clean and committed. */
async function seedPersonal(bm: Bm, dir: string, extraInbox: string[] = []): Promise<{ root: string; bare: string }> {
  const ws = await initWorkspace(bm, dir);
  const personal = join(ws.root, 'brains', 'personal');
  await copySeed('personal', personal);
  for (const f of extraInbox) await cp(join(SCENARIO_SEEDS, ...f.split('/')), join(personal, 'inbox', f.split('/').pop()!));
  await doctorClean(bm, ws.root, 'personal');
  await step(bm, ws.root, ['commit', '-m', 'Seed scenario notes']);
  return ws;
}

/** Merges `seeds` (folders of test/fixtures/scenarios) into `brains/personal`, doctor-clean and committed. */
export async function seedNotes(bm: Bm, root: string, seeds: string[], message: string): Promise<void> {
  for (const seed of seeds) await copySeed(seed, join(root, 'brains', 'personal'));
  await doctorClean(bm, root, 'personal');
  await step(bm, root, ['commit', '-m', message]);
}

/** T2's seed: the recipe type and the pad thai note. */
export const seedRecipe = (bm: Bm, root: string): Promise<void> => seedNotes(bm, root, ['recipe'], 'Seed the recipe type and a recipe');

/** scenarios.md Setup: a workspace pushing to `<dir>/remote.git`, seeded and committed. */
export async function personalSetup(bm: Bm, dir: string): Promise<Workspace> {
  const ws = await seedPersonal(bm, dir);
  return { ...ws, seedHead: await git(ws.root, 'rev-parse', 'HEAD') };
}

/**
 * A copy of the workspace `from` (its whole folder: the workspace and its bare remote beside it) in `dir`,
 * with `origin` pointed at the copied bare remote, so the copy shares nothing with `from`.
 */
export async function copyWorkspace(from: Workspace, dir: string): Promise<Workspace> {
  const src = dirname(from.root);
  if (dirname(from.bare) !== src) throw new SetupError(`copy: ${from.bare} is not beside ${from.root}`);
  await cp(src, dir, { recursive: true });
  const root = join(dir, basename(from.root));
  const bare = join(dir, basename(from.bare));
  await git(root, 'remote', 'set-url', 'origin', fwd(bare));
  return { root, bare, seedHead: from.seedHead };
}

/**
 * scenarios.md Shared setup: the personal seed plus the ci-retro inbox item; the run's sandbox brain
 * (published once by `publishSandbox`) mounted as contribute; `brain-handbook` published to
 * `<dir>/brain-handbook.git`, then unmounted and mounted again as read. `exec` is not used yet; it is part
 * of the signature for setups that need gh.
 */
export async function sharedSetup(bm: Bm, _exec: Exec, dir: string, o: { sandboxUrl: string }): Promise<Workspace> {
  const ws = await seedPersonal(bm, dir, ['shared/inbox/2026-11-26-ci-retro.md']);
  await step(bm, ws.root, ['mount', o.sandboxUrl, '--mode', 'contribute']);

  const handbookBare = join(dir, 'brain-handbook.git');
  await mkdir(handbookBare, { recursive: true });
  await git(handbookBare, 'init', '--bare', '-q', '-b', 'main');
  await step(bm, ws.root, ['brain', 'new', 'brain-handbook', '--description', HANDBOOK_DESCRIPTION]);
  await copySeed('shared/brain-handbook', join(ws.root, 'brains', 'brain-handbook'));
  await doctorClean(bm, ws.root, 'brain-handbook');
  await step(bm, ws.root, ['commit', 'brain-handbook', '-m', 'Seed']);
  await step(bm, ws.root, ['brain', 'publish', 'brain-handbook', fwd(handbookBare)]);
  await step(bm, ws.root, ['unmount', 'brain-handbook']);
  await step(bm, ws.root, ['mount', fwd(handbookBare)]);
  return { ...ws, seedHead: await git(ws.root, 'rev-parse', 'HEAD') };
}

/**
 * Run once per run: in a setup workspace under `dir`, `brain new <id>` owned by the sandbox writers team,
 * the brain-sandbox seed, doctor, commit, then `brain publish <id> <url>` (an empty scratch repo).
 */
export async function publishSandbox(bm: Bm, dir: string, o: { id: string; url: string }): Promise<void> {
  const { root } = await initWorkspace(bm, dir);
  await step(bm, root, ['brain', 'new', o.id, '--description', SANDBOX_DESCRIPTION, '--owner', SANDBOX_OWNER]);
  await copySeed('shared/brain-sandbox', join(root, 'brains', o.id));
  await doctorClean(bm, root, o.id);
  await step(bm, root, ['commit', o.id, '-m', 'Seed']);
  await step(bm, root, ['brain', 'publish', o.id, o.url]);
}

/** HEAD sha, or '' in a repo without commits. */
export const headOf = (dir: string) => git(dir, 'rev-parse', '-q', '--verify', 'HEAD').catch(() => '');
/**
 * `git status --porcelain -uall` with unquoted non-ASCII paths, under the repo's own line-ending setting
 * (no `core.autocrlf=false`): clones the CLI made under the user's `autocrlf=true` hold CRLF files, which
 * the override reports as modified whenever the index stat data is stale (right after checkout), and as
 * clean once any other git call has refreshed the index.
 */
export const statusOf = async (dir: string) =>
  (await execa('git', ['-c', 'core.quotePath=false', 'status', '--porcelain', '-uall'], { cwd: dir })).stdout;

/** Workspace-relative posix paths of every file under `root`, skipping `.git` folders, sorted. */
export async function listFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (rel: string) => {
    for (const e of await readdir(join(root, ...rel.split('/').filter(Boolean)), { withFileTypes: true })) {
      if (e.name === '.git') continue;
      const p = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) await walk(p);
      else out.push(p);
    }
  };
  await walk('');
  return out.sort();
}

/**
 * The before state the loop stores in `ctx.vars` before each turn: HEAD and status of the workspace root
 * (`headBefore`, `statusBefore`) and of every `brains/*` git clone (`headBefore:brains/<id>`, …), plus
 * `filesBefore`. The loop adds `attemptStart` itself.
 */
export async function snapshot(root: string): Promise<Record<string, string>> {
  const vars: Record<string, string> = {
    [VAR_HEAD_BEFORE]: await headOf(root),
    [VAR_STATUS_BEFORE]: await statusOf(root),
    [VAR_FILES_BEFORE]: (await listFiles(root)).join('\n'),
  };
  const brains = await readdir(join(root, 'brains'), { withFileTypes: true }).catch(() => []);
  for (const b of brains) {
    if (!b.isDirectory()) continue;
    const dir = `brains/${b.name}`;
    const abs = join(root, 'brains', b.name);
    const isClone = await readdir(abs).then((names) => names.includes('.git'), () => false);
    if (!isClone) continue;
    vars[varKey(VAR_HEAD_BEFORE, dir)] = await headOf(abs);
    vars[varKey(VAR_STATUS_BEFORE, dir)] = await statusOf(abs);
  }
  return vars;
}
