import { chmod, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commandsFor } from '../../../src/commands/index.js';
import { packageVersion } from '../../../src/meta.js';
import { read, run, write } from '../../helpers/cli.js';
import { tempDir } from '../../helpers/fixtures.js';
import { isolateGit } from '../../helpers/git-env.js';
import { fakeHost } from '../../helpers/host.js';
import { emptyRemote, githubAlias, initWorkspace, sharedBrainFiles, sharedRemote } from '../../helpers/remotes.js';
import { git } from '../../helpers/workspace.js';

const exists = (p: string) => stat(p).then(() => true, () => false);
const brainsList = async (root: string) => (await readdir(join(root, 'brains'))).filter((n) => !n.startsWith('.')).sort();
const lsTree = async (dir: string, ref = 'HEAD') => (await git(dir, 'ls-tree', '-r', '--name-only', ref)).trim().split('\n').sort();

async function setup() {
  await isolateGit();
  return initWorkspace();
}
const brainNew = (root: string, ...args: string[]) => run(['brain', 'new', ...args, '--json'], root);
const doctorErrors = async (root: string) => {
  const d = await run(['doctor', '--json'], root);
  return [d.json().data.counts.errors, d.out] as const;
};
const SHARED_FILES = ['.github/workflows/brain-mesh.yml', 'AGENTS.md', 'CLAUDE.md', 'CODEOWNERS', 'areas/.gitkeep', 'brain.yaml', 'index.md', 'maps/.gitkeep', 'notes/.gitkeep', 'projects/.gitkeep', 'sources/.gitkeep', 'types/README.md'];

describe('brain new', () => {
  it('brain new <url>', async () => {
    const { base, root } = await setup();
    const url = await emptyRemote(base, 'brain-ideas');
    const r = await brainNew(root, url, '--description', 'Ideas we are still shaping.');
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ id: 'brain-ideas', url, mode: 'contribute', path: 'brains/brain-ideas', published: true, pushed: true });

    expect((await git(url, 'rev-list', '--count', 'main')).trim()).toBe('1');
    expect(await lsTree(url, 'main')).toEqual(SHARED_FILES);
    const brainYaml = await git(url, 'show', 'main:brain.yaml');
    expect(brainYaml).toContain('id: brain-ideas');
    expect(brainYaml).toContain('owner: "@octo-user"');
    expect(brainYaml).toContain('description: Ideas we are still shaping.');

    const dir = join(root, 'brains', 'brain-ideas');
    expect((await git(dir, 'remote', 'get-url', 'origin')).trim()).toBe(url);
    expect((await git(dir, 'rev-parse', '--abbrev-ref', 'main@{u}')).trim()).toBe('origin/main');
    expect(await read(root, 'mesh.yaml')).toContain(`  - id: brain-ideas\n    url: ${url}\n    mode: contribute\n`);
    expect((await git(root, 'log', '-1', '--format=%s')).trim()).toBe('Create brain brain-ideas');
    expect((await git(root, 'status', '--porcelain')).trim()).toBe('');
    const [errors, out] = await doctorErrors(root);
    expect(errors, out).toBe(0);
  });

  it('brain new <url> refuses', async () => {
    const { base, root } = await setup();
    const mesh = await read(root, 'mesh.yaml');
    const before = await brainsList(root);
    const check = async (label: string) => {
      expect(await read(root, 'mesh.yaml'), label).toBe(mesh);
      expect(await brainsList(root), label).toEqual(before);
    };

    const full = await sharedRemote(base, 'brain-full');
    expect((await brainNew(root, full, '--description', 'x')).json().error.code).toBe('E_REMOTE_NOT_EMPTY');
    await check('not empty');

    const readOnly = fakeHost({ permissions: { 'acme/brain-ideas': 'read' } });
    const refused = await run(['brain', 'new', 'https://github.com/acme/brain-ideas.git', '--description', 'x', '--json'], root, commandsFor(readOnly));
    expect(refused.json().error.code).toBe('E_NO_PUSH_RIGHTS');
    expect(readOnly.calls).toEqual(['permission acme/brain-ideas']);
    await check('no push rights');

    await mkdir(join(root, 'brains', 'brain-taken'));
    const taken = await emptyRemote(base, 'brain-taken');
    expect((await brainNew(root, taken, '--description', 'x')).json().error.code).toBe('E_MOUNT_EXISTS');
    expect(await read(root, 'mesh.yaml')).toBe(mesh);
    expect(await readdir(join(root, 'brains', 'brain-taken'))).toEqual([]);
    expect((await git(taken, 'rev-list', '--all', '--count')).trim()).toBe('0');
  });

  it('a push GitHub refuses for want of the workflow scope names the gh command that fixes it', async () => {
    const { base, root } = await setup();
    const url = await emptyRemote(base, 'brain-ideas');
    await writeFile(join(url, 'hooks', 'pre-receive'), '#!/bin/sh\necho "refusing to allow an OAuth App to create or update workflow .github/workflows/brain-mesh.yml without workflow scope" >&2\nexit 1\n', { encoding: 'utf8', mode: 0o755 });
    const r = await brainNew(root, url, '--description', 'Ideas.');
    expect(r.json().error, r.out).toMatchObject({ code: 'E_GIT', message: expect.stringContaining('gh auth refresh -h github.com -s workflow') });
  });

  // The render reports write failures as warnings, so it can't be made to throw; a pre-push hook that
  // breaks mesh.yaml makes the editMesh after the push throw E_MESH_INVALID instead.
  it('a failure after the push names the mount command', async () => {
    const hooks = await tempDir('bm hooks ');
    await writeFile(join(hooks, 'pre-push'), '#!/bin/sh\nprintf "mounts: [\\n" > ../../mesh.yaml\n', { encoding: 'utf8', mode: 0o755 });
    await isolateGit({ extra: ['[core]', `\thooksPath = ${hooks.replace(/\\/g, '/')}`] });
    const { base, root } = await initWorkspace();
    const url = await emptyRemote(base, 'brain-ideas');
    const r = await brainNew(root, url, '--description', 'Ideas.');
    expect(r.code, r.out).toBe(1);
    const message = r.json().error.message as string;
    expect(r.json().error.code).toBe('E_MESH_INVALID');
    expect(message.endsWith(`; ${url} already holds the brain: run brain-mesh mount ${url} --mode contribute`), message).toBe(true);
    expect((await git(url, 'log', '-1', '--format=%s', 'main')).trim()).toBe('Create brain brain-ideas');
    expect(await exists(join(root, 'brains', 'brain-ideas'))).toBe(false);
  });

  it('brain new <id>', async () => {
    const { root } = await setup();
    const r = await brainNew(root, 'brain-ideas', '--description', 'Ideas.', '--owner', '@acme/thinkers', '--name', 'Ideas');
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ id: 'brain-ideas', url: null, mode: 'contribute', published: false });
    const dir = join(root, 'brains', 'brain-ideas');
    expect((await git(dir, 'rev-list', '--count', 'main')).trim()).toBe('1');
    expect((await git(dir, 'log', '-1', '--format=%s')).trim()).toBe('Create brain brain-ideas');
    expect((await git(dir, 'remote')).trim()).toBe('');
    expect(await lsTree(dir)).toEqual(SHARED_FILES);
    const brainYaml = await read(root, 'brains/brain-ideas/brain.yaml');
    expect(brainYaml).toContain('name: Ideas');
    expect(brainYaml).toContain('owner: "@acme/thinkers"');
    const mesh = await read(root, 'mesh.yaml');
    expect(mesh).toContain('  - id: brain-ideas\n    mode: contribute\n');
    expect(mesh).not.toContain('url:');
    const [errors, out] = await doctorErrors(root);
    expect(errors, out).toBe(0);
  });

  it('brain new rejects a bad id or a missing description', async () => {
    const { root } = await setup();
    const mesh = await read(root, 'mesh.yaml');
    expect((await brainNew(root, 'Brain_Ideas', '--description', 'x')).json().error.code).toBe('E_USAGE');
    expect((await brainNew(root, 'personal', '--description', 'x')).json().error.code).toBe('E_MOUNT_EXISTS');
    const missing = await brainNew(root, 'brain-ideas');
    expect(missing.json().error.code).toBe('E_USAGE');
    expect(missing.code).toBe(2);
    expect(await read(root, 'mesh.yaml')).toBe(mesh);
    expect(await exists(join(root, 'brains', 'brain-ideas'))).toBe(false);
  });
});

describe('brain publish', () => {
  const publish = (root: string, ...args: string[]) => run(['brain', 'publish', ...args, '--json'], root);

  it('brain publish', async () => {
    const { base, root } = await setup();
    expect((await brainNew(root, 'brain-ideas', '--description', 'Ideas.')).code).toBe(0);
    const url = await emptyRemote(base, 'brain-ideas');
    const r = await publish(root, 'brain-ideas', url);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ id: 'brain-ideas', url, pushed: true });

    const dir = join(root, 'brains', 'brain-ideas');
    expect((await git(url, 'rev-parse', 'main')).trim()).toBe((await git(dir, 'rev-parse', 'HEAD')).trim());
    expect((await git(dir, 'rev-parse', '--abbrev-ref', 'main@{u}')).trim()).toBe('origin/main');
    expect(await read(root, 'mesh.yaml')).toContain(`  - id: brain-ideas\n    url: ${url}\n    mode: contribute\n`);
    expect((await git(root, 'log', '-1', '--format=%s')).trim()).toBe('Publish brain brain-ideas');
    const mounts = await run(['mounts', '--json'], root);
    expect(mounts.json().data.brains[1]).toMatchObject({ id: 'brain-ideas', url, published: true });
  });

  it('brain publish resolves a relative URL against the working folder', async () => {
    const { base, root } = await setup();
    expect((await brainNew(root, 'brain-ideas', '--description', 'Ideas.')).code).toBe(0);
    const bare = await emptyRemote(base, 'brain-ideas');
    const rel = relative(root, bare);
    const r = await publish(root, 'brain-ideas', rel);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ id: 'brain-ideas', url: resolve(root, rel), pushed: true });
    expect(await read(root, 'mesh.yaml')).toContain(`    url: ${resolve(root, rel)}\n`);
    const dir = join(root, 'brains', 'brain-ideas');
    expect((await git(bare, 'rev-parse', 'main')).trim()).toBe((await git(dir, 'rev-parse', 'HEAD')).trim());
  });

  it('publish of a missing folder says so', async () => {
    const { base, root } = await setup();
    expect((await brainNew(root, 'brain-ideas', '--description', 'Ideas.')).code).toBe(0);
    expect((await brainNew(root, 'brain-bare', '--description', 'Bare.')).code).toBe(0);
    const mesh = await read(root, 'mesh.yaml');
    await rm(join(root, 'brains', 'brain-ideas'), { recursive: true, force: true });
    await rm(join(root, 'brains', 'brain-bare', '.git'), { recursive: true, force: true });
    for (const id of ['brain-ideas', 'brain-bare']) {
      const r = await publish(root, id, await emptyRemote(base, id));
      expect(r.json().error, id).toMatchObject({ code: 'E_GIT', message: `brains/${id}/ is missing or not a git clone; run brain-mesh sync` });
    }
    expect(await read(root, 'mesh.yaml')).toBe(mesh);
  });

  it('a new brain knows origin HEAD', async () => {
    const { base, root } = await setup();
    const url = await emptyRemote(base, 'brain-new-head');
    expect((await brainNew(root, url, '--description', 'Heads.')).code).toBe(0);
    expect((await git(join(root, 'brains', 'brain-new-head'), 'symbolic-ref', 'refs/remotes/origin/HEAD')).trim()).toBe('refs/remotes/origin/main');
    expect((await brainNew(root, 'brain-later', '--description', 'Later.')).code).toBe(0);
    const later = await emptyRemote(base, 'brain-later');
    expect((await publish(root, 'brain-later', later)).code).toBe(0);
    expect((await git(join(root, 'brains', 'brain-later'), 'symbolic-ref', 'refs/remotes/origin/HEAD')).trim()).toBe('refs/remotes/origin/main');
  });

  it('brain publish refuses', async () => {
    const { base, root } = await setup();
    expect((await brainNew(root, 'brain-ideas', '--description', 'Ideas.')).code).toBe(0);
    const published = await emptyRemote(base, 'brain-done');
    expect((await brainNew(root, published, '--description', 'Done.')).code).toBe(0);
    const mesh = await read(root, 'mesh.yaml');

    const other = await emptyRemote(base, 'brain-other');
    expect((await publish(root, 'brain-ideas', other)).json().error.code).toBe('E_REPO_NAME');
    const again = await emptyRemote(join(base, 'again'), 'brain-done');
    expect((await publish(root, 'brain-done', again)).json().error.code).toBe('E_ALREADY_PUBLISHED');
    expect((await publish(root, 'brain-nope', other)).json().error.code).toBe('E_UNKNOWN_BRAIN');
    await mkdir(join(base, 'full'));
    const full = await sharedRemote(join(base, 'full'), 'brain-ideas');
    expect((await publish(root, 'brain-ideas', full)).json().error.code).toBe('E_REMOTE_NOT_EMPTY');
    expect(await read(root, 'mesh.yaml')).toBe(mesh);
    expect((await git(join(root, 'brains', 'brain-ideas'), 'remote')).trim()).toBe('');
  });
});

describe('brain upgrade', () => {
  const upgrade = (root: string, id: string, ...args: string[]) => run(['brain', 'upgrade', id, ...args, '--json'], root);
  const status = (dir: string) => git(dir, 'status', '--porcelain', '--untracked-files=all');
  const asSchema1 = (files: Record<string, string>): Record<string, string> => {
    const { 'types/README.md': _gone, ...rest } = files;
    return { ...rest, 'brain.yaml': files['brain.yaml']!.replace(/^schema: 3$/m, 'schema: 1') };
  };
  /** An unpublished brain-ideas, put back on schema 1 in one commit. */
  async function schema1Brain() {
    const ws = await setup();
    expect((await brainNew(ws.root, 'brain-ideas', '--description', 'Ideas.')).code).toBe(0);
    const dir = join(ws.root, 'brains', 'brain-ideas');
    await writeFile(join(dir, 'brain.yaml'), (await readFile(join(dir, 'brain.yaml'), 'utf8')).replace(/^schema: 3$/m, 'schema: 1'), 'utf8');
    await rm(join(dir, 'types'), { recursive: true });
    await git(dir, 'add', '-A');
    await git(dir, 'commit', '-q', '-m', 'Back to schema 1');
    return { ...ws, dir };
  }

  it('an unpublished brain off main is refused before anything is written, also in a dry run', async () => {
    const { root, dir } = await schema1Brain();
    await git(dir, 'switch', '-q', '-c', 'draft');
    const head = (await git(dir, 'rev-parse', 'HEAD')).trim();
    for (const dry of [['--dry-run'], []]) {
      const r = await upgrade(root, 'brain-ideas', ...dry);
      expect(r.code, r.out).toBe(1);
      expect(r.json().error).toEqual({
        code: 'E_GIT',
        message: 'brains/brain-ideas/ is on branch draft, but brain publish pushes main; run git switch main in brains/brain-ideas/ first',
      });
    }
    expect((await git(dir, 'rev-parse', 'HEAD')).trim()).toBe(head);
    expect((await status(dir)).trim()).toBe('');
    expect(await read(root, 'brains/brain-ideas/brain.yaml')).toMatch(/^schema: 1$/m);
  });

  it('refuses a brain with a relation key that is not a link, before writing anything', async () => {
    const { root, dir } = await schema1Brain();
    await write(root, 'brains/brain-ideas/notes/n.md', '---\ntype: note\nsummary: A note.\nupdated: 2026-11-27\ndepends_on: the old runbook\n---\n# N\n');
    await git(dir, 'add', '-A');
    await git(dir, 'commit', '-q', '-m', 'A note');
    const head = (await git(dir, 'rev-parse', 'HEAD')).trim();
    for (const dry of [['--dry-run'], []]) {
      const r = await upgrade(root, 'brain-ideas', ...dry);
      expect(r.code, r.out).toBe(1);
      expect(r.json().error).toEqual({
        code: 'E_TYPE_COLLISION',
        message: 'brain brain-ideas cannot move to schema 3: these frontmatter keys must be relative links to .md notes: notes/n.md (depends_on); rename or fix them first',
      });
    }
    expect((await git(dir, 'rev-parse', 'HEAD')).trim()).toBe(head);
    expect((await status(dir)).trim()).toBe('');
    expect(await read(root, 'brains/brain-ideas/brain.yaml')).toMatch(/^schema: 1$/m);
  });

  it('commits an unpublished brain directly', async () => {
    const { root, dir } = await schema1Brain();
    const r = await upgrade(root, 'brain-ideas');
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ id: 'brain-ideas', from: 1, to: 3, upgraded: true, route: 'direct', pr: null, dryRun: false });
    expect(r.json().data.files).toEqual(expect.arrayContaining(['brain.yaml', 'types/README.md']));
    expect((await git(dir, 'log', '-1', '--format=%s')).trim()).toBe('Upgrade brain schema from 1 to 3');
    expect((await git(dir, 'rev-list', '--count', 'HEAD')).trim()).toBe('3');
    expect((await status(dir)).trim()).toBe('');
    expect(await read(root, 'brains/brain-ideas/brain.yaml')).toMatch(/^schema: 3$/m);
    const [errors, out] = await doctorErrors(root);
    expect(errors, out).toBe(0);
    const again = await run(['brain', 'upgrade', 'brain-ideas'], root);
    expect(again.out).toContain('is already on schema 3');
  });

  it('text output names the commit', async () => {
    const { root, dir } = await schema1Brain();
    const r = await run(['brain', 'upgrade', 'brain-ideas'], root);
    const sha = (await git(dir, 'rev-parse', '--short=7', 'HEAD')).trim();
    expect(r.out.trim()).toBe(`Upgraded brain-ideas from schema 1 to 3: ${sha}.`);
  });

  it('opens a PR for a published brain', async () => {
    const base = await tempDir('bm upgrade pr ');
    await isolateGit({ extra: githubAlias(base) });
    const ws = await initWorkspace(base);
    const bare = await sharedRemote(base, 'brain-sre', asSchema1(sharedBrainFiles('brain-sre')));
    const host = fakeHost();
    const commands = commandsFor(host);
    expect((await run(['mount', 'https://github.com/acme/brain-sre.git', '--mode', 'contribute', '--json'], ws.root, commands)).code).toBe(0);
    const dir = join(ws.root, 'brains', 'brain-sre');
    const r = await run(['brain', 'upgrade', 'brain-sre', '--json'], ws.root, commands);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ id: 'brain-sre', from: 1, to: 3, upgraded: true, route: 'pr', pr: { number: 1, url: 'https://github.com/acme/brain-sre/pull/1' } });
    expect(host.prs).toHaveLength(1);
    expect(host.prs[0]).toMatchObject({
      title: 'Upgrade brain schema from 1 to 3',
      body: `Brains on schema 3 need brain-mesh ${packageVersion()} or newer; every contributor has to upgrade before working in this brain.`,
    });
    const branch = host.prs[0]!.head;
    expect((await git(bare, 'log', '--format=%s', `main..${branch}`)).trim()).toBe('Upgrade brain schema from 1 to 3');
    expect((await git(dir, 'branch', '--show-current')).trim()).toBe('main');
    expect((await status(dir)).trim()).toBe('');
  });

  describe('warns when this core is not on npm latest yet', () => {
    /** A published schema-1 brain-sre, mounted through `host`. */
    async function published(host: ReturnType<typeof fakeHost>) {
      const base = await tempDir('bm upgrade latest ');
      await isolateGit({ extra: githubAlias(base) });
      const ws = await initWorkspace(base);
      await sharedRemote(base, 'brain-sre', asSchema1(sharedBrainFiles('brain-sre')));
      expect((await run(['mount', 'https://github.com/acme/brain-sre.git', '--mode', 'contribute', '--json'], ws.root, commandsFor(host))).code).toBe(0);
      return ws.root;
    }
    const message = (latest: string) =>
      `brain-mesh ${packageVersion()} is not on npm latest yet (latest is ${latest}); the brain's CI installs latest and fails its doctor check on schema 3 until ${packageVersion()} or newer is promoted to latest, so merge the upgrade PR after that`;

    it('names latest in the PR route and in a dry run', async () => {
      const host = fakeHost({ latestCore: '0.0.1' });
      const root = await published(host);
      for (const dry of [['--dry-run'], []]) {
        const r = await run(['brain', 'upgrade', 'brain-sre', ...dry, '--json'], root, commandsFor(host));
        expect(r.code, r.out).toBe(0);
        expect(r.json().warnings).toEqual([{ code: 'W_CORE_NOT_LATEST', message: message('0.0.1') }]);
      }
    });

    it('says nothing when latest is this version or unknown', async () => {
      for (const latestCore of [packageVersion(), null]) {
        const host = fakeHost({ latestCore });
        const root = await published(host);
        const r = await run(['brain', 'upgrade', 'brain-sre', '--json'], root, commandsFor(host));
        expect(r.code, r.out).toBe(0);
        expect(r.json().warnings ?? []).toEqual([]);
      }
    });

    it('says nothing for an unpublished brain, which has no CI', async () => {
      const { root } = await schema1Brain();
      const r = await run(['brain', 'upgrade', 'brain-ideas', '--json'], root, commandsFor(fakeHost({ latestCore: '0.0.1' })));
      expect(r.code, r.out).toBe(0);
      expect(r.json().warnings ?? []).toEqual([]);
    });
  });

  it('a rerun while the upgrade PR is open names it and changes nothing', async () => {
    const base = await tempDir('bm upgrade rerun ');
    await isolateGit({ extra: githubAlias(base) });
    const ws = await initWorkspace(base);
    const bare = await sharedRemote(base, 'brain-sre', asSchema1(sharedBrainFiles('brain-sre')));
    const first = fakeHost();
    expect((await run(['mount', 'https://github.com/acme/brain-sre.git', '--mode', 'contribute', '--json'], ws.root, commandsFor(first))).code).toBe(0);
    expect((await run(['brain', 'upgrade', 'brain-sre', '--json'], ws.root, commandsFor(first))).code).toBe(0);
    const branch = first.prs[0]!.head;
    const url = 'https://github.com/acme/brain-sre/pull/1';
    const host = fakeHost({ openPrs: { [`acme/brain-sre ${branch}`]: url } });
    const dir = join(ws.root, 'brains', 'brain-sre');
    const head = (await git(dir, 'rev-parse', 'HEAD')).trim();
    const branches = (await git(bare, 'branch', '--list')).trim();

    const r = await run(['brain', 'upgrade', 'brain-sre', '--json'], ws.root, commandsFor(host));
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ id: 'brain-sre', from: 1, to: 3, upgraded: false, pending: true, files: [], route: 'pr', pr: { number: 1, url } });
    expect(host.prs).toHaveLength(0);
    expect((await git(bare, 'branch', '--list')).trim()).toBe(branches);
    expect((await git(dir, 'rev-parse', 'HEAD')).trim()).toBe(head);
    expect((await status(dir)).trim()).toBe('');
    expect(await read(ws.root, 'brains/brain-sre/brain.yaml')).toMatch(/^schema: 1$/m);
    const text = await run(['brain', 'upgrade', 'brain-sre'], ws.root, commandsFor(host));
    expect(text.out.trim()).toBe(`brain-sre already has an open upgrade pull request: ${url}. Once it is merged, run brain-mesh sync.`);
  });

  it('--dry-run lists the files and changes nothing', async () => {
    const { root, dir } = await schema1Brain();
    const head = (await git(dir, 'rev-parse', 'HEAD')).trim();
    const r = await upgrade(root, 'brain-ideas', '--dry-run');
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ from: 1, to: 3, upgraded: true, dryRun: true, pr: null });
    expect(r.json().data.files).toEqual(expect.arrayContaining(['brain.yaml', 'types/README.md']));
    expect((await status(dir)).trim()).toBe('');
    expect((await git(dir, 'rev-parse', 'HEAD')).trim()).toBe(head);
  });

  it('refuses personal, unknown and read mounts', async () => {
    const { base, root } = await setup();
    const personal = await upgrade(root, 'personal');
    expect(personal.json().error).toMatchObject({ code: 'E_USAGE', message: 'the personal brain is upgraded by brain-mesh upgrade' });
    expect((await upgrade(root, 'brain-nope')).json().error.code).toBe('E_UNKNOWN_BRAIN');
    const url = await sharedRemote(base, 'brain-sre');
    expect((await run(['mount', url, '--json'], root)).code).toBe(0);
    expect((await upgrade(root, 'brain-sre')).json().error.code).toBe('E_READ_ONLY');
  });

  it('refuses uncommitted changes and writes nothing', async () => {
    const { root, dir } = await schema1Brain();
    await writeFile(join(dir, 'notes', 'idea.md'), '---\ntype: note\nsummary: An idea.\nupdated: 2026-11-27\n---\n# An idea\n', 'utf8');
    const before = await status(dir);
    const r = await upgrade(root, 'brain-ideas');
    expect(r.json().error.code).toBe('E_MOUNT_DIRTY');
    expect(await status(dir)).toBe(before);
    expect(await read(root, 'brains/brain-ideas/brain.yaml')).toMatch(/^schema: 1$/m);
  });

  it('a brain already on the schema is a no-op', async () => {
    const { root } = await setup();
    await brainNew(root, 'brain-ideas', '--description', 'Ideas.');
    const dir = join(root, 'brains', 'brain-ideas');
    const head = (await git(dir, 'rev-parse', 'HEAD')).trim();
    const r = await upgrade(root, 'brain-ideas');
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ from: 3, to: 3, upgraded: false, files: [], route: null, pr: null });
    expect((await git(dir, 'rev-parse', 'HEAD')).trim()).toBe(head);
  });

  it('a failed gate undoes the upgrade, and a rerun succeeds', async () => {
    const { root, dir } = await schema1Brain();
    await writeFile(join(dir, 'notes', 'broken.md'), '---\ntype: note\nupdated: 2026-11-27\n---\n# Broken\n', 'utf8');
    await git(dir, 'add', '-A');
    await git(dir, 'commit', '-q', '-m', 'Add a broken note');
    const r = await upgrade(root, 'brain-ideas');
    expect(r.json().error.code).toBe('E_DOCTOR_ERRORS');
    expect(r.json().error.message).toContain('the upgrade was undone; fix the problem and run brain upgrade again');
    expect((await status(dir)).trim()).toBe('');
    expect(await read(root, 'brains/brain-ideas/brain.yaml')).toMatch(/^schema: 1$/m);
    await git(dir, 'rm', '-q', 'notes/broken.md');
    await git(dir, 'commit', '-q', '-m', 'Remove it');
    const again = await upgrade(root, 'brain-ideas');
    expect(again.code, again.out).toBe(0);
    expect(again.json().data.upgraded).toBe(true);
  });

  it('a published brain with a local commit is refused', async () => {
    const base = await tempDir('bm upgrade local ');
    await isolateGit({ extra: githubAlias(base) });
    const ws = await initWorkspace(base);
    await sharedRemote(base, 'brain-sre', asSchema1(sharedBrainFiles('brain-sre')));
    const commands = commandsFor(fakeHost());
    expect((await run(['mount', 'https://github.com/acme/brain-sre.git', '--mode', 'contribute', '--json'], ws.root, commands)).code).toBe(0);
    const dir = join(ws.root, 'brains', 'brain-sre');
    await writeFile(join(dir, 'notes', 'x.md'), '# X\n', 'utf8');
    await git(dir, 'add', '-A');
    await git(dir, 'commit', '-q', '-m', 'local');
    const r = await run(['brain', 'upgrade', 'brain-sre', '--json'], ws.root, commands);
    expect(r.json().error.code).toBe('E_MOUNT_DIRTY');
    expect((await status(dir)).trim()).toBe('');
    expect(await read(ws.root, 'brains/brain-sre/brain.yaml')).toMatch(/^schema: 1$/m);
  });

  it('a failure while regenerating files undoes the upgrade', async (ctx) => {
    const { root, dir } = await schema1Brain();
    const agents = join(dir, 'AGENTS.md');
    // A stale generated file, committed, so that the upgrade has to rewrite it.
    await writeFile(agents, '# stale\n', 'utf8');
    await git(dir, 'add', '-A');
    await git(dir, 'commit', '-q', '-m', 'Stale AGENTS.md');
    await chmod(agents, 0o444);
    try {
      const writable = await writeFile(agents, (await readFile(agents, 'utf8')), 'utf8').then(() => true, () => false);
      if (writable) ctx.skip('chmod does not make files read-only on this platform');
      const r = await upgrade(root, 'brain-ideas');
      expect(r.json().error.code).toBe('E_INTERNAL');
      expect(r.json().error.message).toContain('the upgrade was undone');
      await chmod(agents, 0o644);
      expect((await status(dir)).trim()).toBe('');
      expect(await read(root, 'brains/brain-ideas/brain.yaml')).toMatch(/^schema: 1$/m);
    } finally {
      await chmod(agents, 0o644);
    }
  });

  it('--to is checked', async () => {
    const { root } = await schema1Brain();
    const high = await upgrade(root, 'brain-ideas', '--to', '4');
    expect(high.json().error).toMatchObject({ code: 'E_USAGE', message: 'this core supports brain schema up to 3' });
    for (const bad of ['0', 'two', '1.5', '-1']) expect((await upgrade(root, 'brain-ideas', `--to=${bad}`)).json().error.code, bad).toBe('E_USAGE');
  });
});
