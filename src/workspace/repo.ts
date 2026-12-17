import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { git, gitOk, pushFailure } from '../git.js';
import { replaceBlock } from '../generate/blocks.js';
import { CliError, ErrorCode, type Warning } from '../output.js';

/** The workspace files `mount`, `unmount`, `brain new` and `brain publish` commit (chunk 9 plan, decision 2). */
export const WORKSPACE_CONFIG = ['mesh.yaml', 'AGENTS.md', '.gitignore'] as const;

const firstLine = (s: string) => s.trim().split('\n')[0]!.trim();
const exists = (p: string) => stat(p).then(() => true, () => false);

/** True while a rebase stopped (e.g. on a conflict) is in progress. */
async function rebaseInProgress(root: string): Promise<boolean> {
  for (const name of ['rebase-merge', 'rebase-apply']) {
    const p = await gitOk(root, ['rev-parse', '--git-path', name]);
    if (await exists(isAbsolute(p) ? p : join(root, p))) return true;
  }
  return false;
}

/** Throws `E_GIT` unless git knows who commits (`user.name` and `user.email`); call before any change. */
export async function assertGitIdentity(root: string): Promise<void> {
  if ((await git(root, ['var', 'GIT_COMMITTER_IDENT'])).exitCode !== 0) {
    throw new CliError(ErrorCode.Git, 'git does not know who you are; set git config --global user.name and user.email');
  }
}

/**
 * `-c user.name=… -c user.email=…` for the identity git resolves in the workspace `root`, so a commit
 * made in a temporary clone has the same author as the workspace's own commits. Unset keys are left out.
 */
export async function identityArgs(root: string): Promise<string[]> {
  const args: string[] = [];
  for (const key of ['user.name', 'user.email']) {
    const r = await git(root, ['config', key]);
    if (r.exitCode === 0 && r.stdout.trim() !== '') args.push('-c', `${key}=${r.stdout.trim()}`);
  }
  return args;
}

/** The text outside the managed block of `.gitignore`, or null when the block cannot be told apart (e.g. conflict markers). */
function outsideManagedBlock(text: string): string | null {
  const r = replaceBlock(text, 'managed', '', 'append', 'hash');
  return r.ok ? r.text.replace(/\r\n/g, '\n') : null;
}

/** True when `.gitignore` differs from `HEAD` outside the managed block that `sync` and `init` regenerate. */
async function gitignoreEdited(root: string): Promise<boolean> {
  const head = await git(root, ['show', 'HEAD:.gitignore']);
  const now = await readFile(join(root, '.gitignore'), 'utf8').catch(() => null);
  if (head.exitCode !== 0 || now === null) return true; // new or deleted relative to HEAD
  const a = outsideManagedBlock(head.stdout);
  const b = outsideManagedBlock(now);
  return a === null || b === null || a !== b;
}

/** True when `now` differs from `head` only in its top-level `brain_mesh:` line (line endings ignored). */
export function pinOnlyChange(head: string, now: string): boolean {
  const pin = /^brain_mesh:.*$/m;
  // Trailing newlines don't count: git output read through execa has its last one stripped.
  const norm = (t: string) => t.replace(/\r\n/g, '\n').replace(/\n+$/, '');
  const a = norm(head);
  const line = pin.exec(a)?.[0];
  return line !== undefined && norm(now).replace(pin, line) === a;
}

/** The `brain_mesh` pin of `mesh.yaml` at `HEAD`, or null when there is none. */
export async function headPin(root: string): Promise<string | null> {
  const r = await git(root, ['show', 'HEAD:mesh.yaml']);
  if (r.exitCode !== 0) return null;
  const v = /^brain_mesh:[ \t]*["']?([^"'\s#]+)/m.exec(r.stdout)?.[1];
  return v ?? null;
}

/**
 * Throws `E_WORKSPACE_DIRTY` when `mesh.yaml` or `.gitignore` has uncommitted changes: `command`
 * commits both, and would sweep the user's own edit into its commit. `AGENTS.md` is generated, so it doesn't
 * count. `.gitignore` counts only outside its managed block, which `sync` regenerates without committing.
 */
export async function assertConfigClean(root: string, command: string, opts: { pinOnly?: boolean } = {}): Promise<void> {
  const out = await gitOk(root, ['status', '--porcelain', '-z', '--untracked-files=all', '--', 'mesh.yaml', '.gitignore']);
  const changed = new Set(
    out
      .split('\0')
      .filter((e) => e.length > 3)
      .map((e) => e.slice(3)),
  );
  if (changed.has('.gitignore') && !(await gitignoreEdited(root))) changed.delete('.gitignore');
  // `upgrade` writes the pin before its commit; after a failed commit that pin alone is not the user's edit.
  if (opts.pinOnly === true && changed.has('mesh.yaml')) {
    const head = await git(root, ['show', 'HEAD:mesh.yaml']);
    const now = await readFile(join(root, 'mesh.yaml'), 'utf8').catch(() => null);
    if (head.exitCode === 0 && now !== null && pinOnlyChange(head.stdout, now)) changed.delete('mesh.yaml');
  }
  const files = ['mesh.yaml', '.gitignore'].filter((f) => changed.has(f));
  if (files.length === 0) return;
  const many = files.length > 1;
  throw new CliError(
    ErrorCode.WorkspaceDirty,
    `${files.join(' and ')} ${many ? 'have' : 'has'} uncommitted changes, and ${command} commits ${many ? 'them' : 'it'}; commit or discard them first`,
  );
}

/** Fails unless `url` is reachable and holds no refs; `what` names the command that needs it empty. */
export async function assertEmptyRemote(cwd: string, url: string, what: string): Promise<void> {
  const r = await git(cwd, ['ls-remote', url], { network: true });
  if (r.exitCode !== 0) throw new CliError(ErrorCode.Git, `cannot reach ${url}: ${firstLine(r.stderr)}`);
  if (r.stdout.trim() !== '') throw new CliError(ErrorCode.RemoteNotEmpty, `${url} already has commits; ${what} needs an empty repo`);
}

/** Commits the changed ones of `paths` (and nothing else); returns the commit, or null when none changed. */
export async function commitPaths(root: string, paths: readonly string[], message: string): Promise<string | null> {
  return (await commitChanged(root, paths, message)) ? gitOk(root, ['rev-parse', 'HEAD']) : null;
}

/**
 * `commitPaths` without reading the commit back: true when it committed, false when none of `paths`
 * changed. Nothing runs after the commit, so a throw always means nothing was committed.
 */
export async function commitChanged(root: string, paths: readonly string[], message: string): Promise<boolean> {
  const status = await gitOk(root, ['status', '--porcelain', '-z', '--untracked-files=all', '--', ...paths]);
  const changed = status
    .split('\0')
    .filter((e) => e.length > 3)
    .map((e) => e.slice(3));
  if (changed.length === 0) return false;
  await gitOk(root, ['add', '-A', '--', ...changed]);
  await gitOk(root, ['commit', '-q', '-m', message, '--', ...changed]);
  return true;
}

/**
 * Pulls with rebase and pushes the workspace repo. Other changes are stashed with `--index` and
 * restored. Throws `E_SYNC_CONFLICT` when the rebase stops; warns with `W_NO_UPSTREAM`,
 * `W_PULL_FAILED`, `W_PUSH_FAILED` or `W_STASH_KEPT`.
 */
export async function pullPush(root: string): Promise<{ pushed: boolean; warnings: Warning[] }> {
  const warnings: Warning[] = [];
  let pushed = false;
  const upstream = await git(root, ['rev-parse', '--abbrev-ref', '@{u}']);
  if (upstream.exitCode !== 0) {
    warnings.push({ code: 'W_NO_UPSTREAM', message: 'the workspace has no upstream branch; nothing was pulled or pushed' });
  } else {
    // A stash popped with --index keeps staged changes staged; --autostash would unstage them.
    // Only a stash this run created is popped: `stash push` can save nothing (or fail, e.g. on
    // intent-to-add entries) while status shows changes, and the user's own stash must stay put (final review I3).
    const stashRef = async () => (await git(root, ['rev-parse', '-q', '--verify', 'refs/stash'])).stdout.trim();
    let stashed = false;
    if ((await gitOk(root, ['status', '--porcelain', '--untracked-files=no'])).trim() !== '') {
      const before = await stashRef();
      await git(root, ['stash', 'push', '-q', '-m', 'brain-mesh commit']);
      stashed = (await stashRef()) !== before;
    }
    const restore = async () => {
      if (!stashed) return;
      const pop = await git(root, ['stash', 'pop', '-q', '--index']);
      if (pop.exitCode !== 0) {
        warnings.push({
          code: 'W_STASH_KEPT',
          message: `restoring your other changes conflicted (${firstLine(pop.stderr) || 'git stash pop failed'}): the files may hold conflict markers, and the changes are still in git stash; check git status and git stash list`,
        });
      }
    };
    const pull = await git(root, ['pull', '-q', '--rebase'], { network: true });
    if (pull.exitCode !== 0 && (await rebaseInProgress(root))) {
      const unmerged = await git(root, ['diff', '--name-only', '--diff-filter=U']);
      const files = unmerged.stdout.split('\n').map((f) => f.trim()).filter((f) => f !== '');
      await git(root, ['rebase', '--abort']);
      await restore();
      const what = files.length === 0 ? 'your changes conflict' : `${files.join(', ')} ${files.length === 1 ? 'conflicts' : 'conflict'}`;
      const config = files.some((f) => (WORKSPACE_CONFIG as readonly string[]).includes(f));
      throw new CliError(
        ErrorCode.SyncConflict,
        `your commit is kept locally, but ${what} with ${upstream.stdout.trim()}; nothing was pushed. Run git pull --rebase, resolve the conflict${config ? ' (in mesh.yaml keep both mount entries; take either side of AGENTS.md and .gitignore, brain-mesh regenerates them)' : ''}, git rebase --continue, then brain-mesh sync`,
      );
    }
    await restore();
    if (pull.exitCode !== 0) {
      warnings.push({ code: 'W_PULL_FAILED', message: `could not pull: ${firstLine(pull.stderr)}; nothing was pushed` });
    } else {
      const push = await git(root, ['push', '-q'], { network: true });
      if (push.exitCode === 0) pushed = true;
      else warnings.push({ code: 'W_PUSH_FAILED', message: `could not push: ${pushFailure(push.stderr)}` });
    }
  }
  return { pushed, warnings };
}
