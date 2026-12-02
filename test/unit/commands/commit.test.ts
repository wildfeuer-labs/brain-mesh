import { chmod, mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { initCommand } from '../../../src/commands/init.js';
import { read, run } from '../../helpers/cli.js';
import { tempDir, writeTree } from '../../helpers/fixtures.js';
import { isolateGit } from '../../helpers/git-env.js';
import { fakeHost } from '../../helpers/host.js';
import { git } from '../../helpers/workspace.js';

/** A workspace made by `init` and pushed to a bare repo, plus a second clone of that repo. */
async function setup() {
  await isolateGit();
  const base = await tempDir('bm commit ');
  const root = join(base, 'my workspace');
  const bare = join(base, 'remote.git');
  const other = join(base, 'other machine');
  await mkdir(root);
  await mkdir(bare);
  await git(bare, 'init', '--bare', '-q', '-b', 'main');
  const r = await run(['init', '--json'], root, [initCommand({ host: fakeHost({ repoUrl: bare }) })]);
  if (r.code !== 0) throw new Error(r.out);
  await git(base, 'clone', '-q', bare, other);
  return { root, bare, other };
}

const commit = (root: string, ...args: string[]) => run(['commit', ...args, '--json'], root);

/** Commits `tree` in `dir` and pushes it, as the other machine would. */
async function pushFrom(dir: string, tree: Record<string, string>) {
  await writeTree(dir, tree);
  await git(dir, 'add', '-A');
  await git(dir, 'commit', '-q', '--no-verify', '-m', 'from the other machine');
  await git(dir, 'push', '-q');
}

describe('commit', () => {
  it('an empty message is refused', async () => {
    const { root } = await setup();
    await writeTree(root, { 'brains/personal/inbox/a.md': '# A\n' });
    const before = await git(root, 'status', '--porcelain');
    const r = await commit(root, '-m', '');
    expect(r.code, r.out).toBe(2);
    expect(r.json().error).toMatchObject({ code: 'E_USAGE', message: '--message needs a first line: it is the commit message and the pull request title' });
    expect(await git(root, 'status', '--porcelain')).toBe(before);
  });

  it('a failed git commit leaves nothing staged', async () => {
    const { root } = await setup();
    const hooks = await tempDir('bm hooks ');
    await writeTree(hooks, { 'pre-commit': '#!/bin/sh\necho "hook says no" >&2\nexit 1\n' });
    await chmod(join(hooks, 'pre-commit'), 0o755); // git skips a hook without the executable bit on POSIX
    await git(root, 'config', 'core.hooksPath', hooks.replace(/\\/g, '/'));
    await writeTree(root, { 'brains/personal/inbox/a.md': '# A\n' });
    const r = await commit(root, '-m', 'Capture a');
    expect(r.code, r.out).not.toBe(0);
    expect(r.json().error.code).toBe('E_GIT');
    expect(r.json().error.message).toContain('git commit failed');
    expect((await git(root, 'diff', '--cached', '--name-only')).trim()).toBe('');
  });

  async function failingHook(root: string) {
    const hooks = await tempDir('bm hooks ');
    await writeTree(hooks, { 'pre-commit': '#!/bin/sh\necho "hook says no" >&2\nexit 1\n' });
    await chmod(join(hooks, 'pre-commit'), 0o755);
    await git(root, 'config', 'core.hooksPath', hooks.replace(/\\/g, '/'));
  }

  it('a failed commit keeps what the user staged', async () => {
    const { root } = await setup();
    await failingHook(root);
    await writeTree(root, { 'brains/personal/notes/a.md': '# A\n', 'brains/personal/notes/b.md': '# B\n' });
    await git(root, 'add', 'brains/personal/notes/a.md');
    const r = await commit(root, '-m', 'Capture');
    expect(r.json().error.code).toBe('E_GIT');
    expect((await git(root, 'diff', '--cached', '--name-only')).trim()).toBe('brains/personal/notes/a.md');
    expect((await git(root, 'status', '--porcelain', '--', 'brains/personal/notes/b.md')).trim()).toBe('?? brains/personal/notes/b.md');
  });

  it('a failed commit keeps a partly staged file as it was', async () => {
    const { root } = await setup();
    const lines = Array.from({ length: 20 }, (_, i) => `l${i + 1}`);
    await writeTree(root, { 'brains/personal/notes/n.md': lines.join('\n') + '\n' });
    await git(root, 'add', '-A');
    await git(root, 'commit', '-q', '-m', 'add n');
    const edited = lines.map((l) => (l === 'l2' ? 'L2' : l === 'l19' ? 'L19' : l));
    await writeTree(root, { 'brains/personal/notes/n.md': edited.join('\n') + '\n' });
    const patch = [
      'diff --git a/brains/personal/notes/n.md b/brains/personal/notes/n.md',
      '--- a/brains/personal/notes/n.md',
      '+++ b/brains/personal/notes/n.md',
      '@@ -1,5 +1,5 @@',
      ' l1', '-l2', '+L2', ' l3', ' l4', ' l5', '',
    ].join('\n');
    const patchFile = join(await tempDir('bm patch '), 'one.patch');
    await writeTree(join(patchFile, '..'), { 'one.patch': patch });
    await git(root, 'apply', '--cached', patchFile);
    const before = await git(root, 'diff', '--cached');
    expect(before).toContain('+L2');
    expect(before).not.toContain('+L19');
    await failingHook(root);
    const r = await commit(root, '-m', 'Capture');
    expect(r.json().error.code).toBe('E_GIT');
    expect(await git(root, 'diff', '--cached')).toBe(before);
  });

  it('pushed commits are counted', async () => {
    const { root } = await setup();
    await writeTree(root, { 'brains/personal/inbox/old.md': '# Old\n' });
    await git(root, 'add', '-A');
    await git(root, 'commit', '-q', '-m', 'offline');
    await writeTree(root, { 'brains/personal/inbox/a.md': '# A\n' });
    const r = await commit(root, '-m', 'x');
    expect(r.json().data).toMatchObject({ pushed: true, pushedCommits: 2 });
    await writeTree(root, { 'brains/personal/inbox/b.md': '# B\n' });
    const text = await run(['commit', '-m', 'y'], root);
    expect(text.out).toBe(`Committed 1 file in brains/personal/ (${(await git(root, 'rev-parse', 'HEAD')).slice(0, 7)}) and pushed.\n`);
    await writeTree(root, { 'brains/personal/inbox/c.md': '# C\n' });
    expect((await commit(root, '-m', 'z')).json().data).toMatchObject({ pushed: true, pushedCommits: 1 });
    await git(root, 'commit', '-q', '--allow-empty', '-m', 'e1');
    await git(root, 'commit', '-q', '--allow-empty', '-m', 'e2');
    await writeTree(root, { 'brains/personal/inbox/d.md': '# D\n' });
    const many = await run(['commit', '-m', 'w'], root);
    expect(many.out).toContain('and pushed (3 commits pushed).');
  });

  it('a blank first line is refused', async () => {
    const { root } = await setup();
    await writeTree(root, { 'brains/personal/inbox/a.md': '# A\n' });
    const r = await commit(root, '-m', '  \n\nbody');
    expect(r.code, r.out).toBe(2);
    expect(r.json().error.code).toBe('E_USAGE');
  });

  it('commits only personal paths and pushes', async () => {
    const { root, bare } = await setup();
    await writeTree(root, { 'brains/personal/inbox/a.md': '# A\n', 'tools/x.ts': 'export {};\n' });
    const r = await commit(root, '-m', 'Capture a');
    expect(r.code).toBe(0);
    expect(r.json().data).toMatchObject({ brain: 'personal', committed: true, files: ['brains/personal/inbox/a.md'], pushed: true });
    expect(r.json().data.commit).toBe(await git(root, 'rev-parse', 'HEAD'));
    expect(await git(bare, 'log', '-1', '--format=%s', 'main')).toBe('Capture a');
    expect(await git(root, 'status', '--porcelain', '--', 'tools/x.ts')).toBe('?? tools/x.ts');
  });

  it('other staged changes stay staged', async () => {
    const { root } = await setup();
    await writeTree(root, { 'brains/personal/inbox/a.md': '# A\n' });
    await writeTree(root, { 'AGENTS.md': (await read(root, 'AGENTS.md')) + '\nextra\n' });
    await git(root, 'add', 'AGENTS.md');
    expect((await commit(root, '-m', 'Capture a')).code).toBe(0);
    expect(await git(root, 'diff', '--cached', '--name-only')).toBe('AGENTS.md');
    expect(await git(root, 'show', '--name-only', '--format=', 'HEAD')).toBe('brains/personal/inbox/a.md');
  });

  it('rebases on the remote first', async () => {
    const { root, bare, other } = await setup();
    await pushFrom(other, { 'brains/personal/b.md': '# B\n' });
    await writeTree(root, { 'brains/personal/inbox/a.md': '# A\n' });
    const r = await commit(root, '-m', 'Capture a');
    expect(r.json().data).toMatchObject({ committed: true, pushed: true });
    expect(await git(bare, 'ls-tree', '-r', '--name-only', 'main', 'brains/personal')).toContain('brains/personal/b.md');
    expect(await git(bare, 'ls-tree', '-r', '--name-only', 'main', 'brains/personal')).toContain('brains/personal/inbox/a.md');
    expect(await git(bare, 'rev-list', '--merges', '--count', 'main')).toBe('0');
  });

  it('unstaged changes elsewhere survive the pull', async () => {
    const { root, other } = await setup();
    await pushFrom(other, { 'brains/personal/b.md': '# B\n' });
    const readme = (await read(root, 'tools/README.md')) + 'my edit\n';
    await writeTree(root, { 'tools/README.md': readme, 'brains/personal/inbox/a.md': '# A\n' });
    expect((await commit(root, '-m', 'Capture a')).json().data.pushed).toBe(true);
    expect(await read(root, 'tools/README.md')).toBe(readme);
  });

  it('rebase conflict keeps the local commit', async () => {
    const { root, bare, other } = await setup();
    const index = await read(other, 'brains/personal/index.md');
    await pushFrom(other, { 'brains/personal/index.md': index + 'theirs\n' });
    const before = await git(bare, 'rev-parse', 'main');
    await writeTree(root, { 'brains/personal/index.md': index + 'ours\n' });
    const r = await commit(root, '-m', 'Edit index');
    expect(r.code).toBe(1);
    expect(r.json().error.code).toBe('E_SYNC_CONFLICT');
    const gitDir = join(root, '.git');
    for (const d of ['rebase-merge', 'rebase-apply']) {
      expect(await stat(join(gitDir, d)).then(() => true, () => false)).toBe(false);
    }
    expect(await git(root, 'log', '-1', '--format=%s')).toBe('Edit index');
    expect(await git(bare, 'rev-parse', 'main')).toBe(before);
  });

  it('nothing to commit still pushes earlier commits', async () => {
    const { root, bare } = await setup();
    await writeTree(root, { 'brains/personal/inbox/a.md': '# A\n' });
    await git(root, 'add', '-A');
    await git(root, 'commit', '-q', '-m', 'offline');
    const r = await commit(root, '-m', 'x');
    expect(r.json().data).toMatchObject({ committed: false, commit: null, files: [], pushed: true });
    expect(await git(bare, 'log', '-1', '--format=%s', 'main')).toBe('offline');
  });

  it('an intent-to-add file elsewhere leaves an older stash alone', async () => {
    const { root } = await setup();
    await writeTree(root, { 'tools/README.md': (await read(root, 'tools/README.md')) + 'old work\n' });
    await git(root, 'stash', 'push', '-q', '-m', 'old work');
    await writeTree(root, { 'tools/new.ts': 'export {};\n', 'brains/personal/inbox/a.md': '# A\n' });
    await git(root, 'add', '-N', 'tools/new.ts');
    const r = await commit(root, '-m', 'Capture a');
    expect(r.code).toBe(0);
    expect(r.json().data.committed).toBe(true);
    expect(await git(root, 'stash', 'list', '--format=%s')).toBe('On main: old work');
    expect(await read(root, 'tools/new.ts')).toBe('export {};\n');
  });

  it('no upstream warns', async () => {
    const { root } = await setup();
    await git(root, 'branch', '--unset-upstream');
    await writeTree(root, { 'brains/personal/inbox/a.md': '# A\n' });
    const r = await commit(root, '-m', 'Capture a');
    expect(r.json().data).toMatchObject({ committed: true, pushed: false });
    expect(r.json().warnings.map((w: { code: string }) => w.code)).toEqual(['W_NO_UPSTREAM']);
  });

  it('push failure warns', async () => {
    const { root, bare } = await setup();
    await git(root, 'remote', 'set-url', '--push', 'origin', join(bare, 'missing.git'));
    await writeTree(root, { 'brains/personal/inbox/a.md': '# A\n' });
    const r = await commit(root, '-m', 'Capture a');
    expect(r.code).toBe(0);
    expect(r.json().data).toMatchObject({ committed: true, pushed: false });
    expect(r.json().warnings.map((w: { code: string }) => w.code)).toEqual(['W_PUSH_FAILED']);
  });

  it('pull failure warns and skips the push', async () => {
    const { root, bare } = await setup();
    await git(root, 'remote', 'set-url', 'origin', join(bare, 'missing.git'));
    await writeTree(root, { 'brains/personal/inbox/a.md': '# A\n' });
    const r = await commit(root, '-m', 'Capture a');
    expect(r.json().data).toMatchObject({ committed: true, pushed: false });
    expect(r.json().warnings.map((w: { code: string }) => w.code)).toEqual(['W_PULL_FAILED']);
  });

  it('human output', async () => {
    const { root } = await setup();
    await writeTree(root, { 'brains/personal/inbox/a.md': '# A\n' });
    const r = await run(['commit', '-m', 'Capture a'], root);
    const sha = (await git(root, 'rev-parse', 'HEAD')).slice(0, 7);
    expect(r.out).toBe(`Committed 1 file in brains/personal/ (${sha}) and pushed.\n`);
    expect((await run(['commit', '-m', 'x'], root)).out).toBe('Nothing to commit in brains/personal/.\n');
  });

  it('a brain that is not mounted is unknown', async () => {
    const { root } = await setup();
    expect((await commit(root, 'brain-team-platform', '-m', 'x')).json().error.code).toBe('E_UNKNOWN_BRAIN');
  });

  it('message is required', async () => {
    const { root } = await setup();
    const r = await commit(root);
    expect(r.code).toBe(2);
    expect(r.json().error.code).toBe('E_USAGE');
  });

  it('outside a workspace', async () => {
    await isolateGit();
    expect((await commit(await tempDir(), '-m', 'x')).json().error.code).toBe('E_NO_WORKSPACE');
  });
});
