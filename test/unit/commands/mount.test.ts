import { spawn, type ChildProcess } from 'node:child_process';
import { chmod, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commandsFor } from '../../../src/commands/index.js';
import { removeOrSay } from '../../../src/mount/clone.js';
import { CliError } from '../../../src/output.js';
import { read, run, write } from '../../helpers/cli.js';
import { tempDir, writeTree } from '../../helpers/fixtures.js';
import { isolateGit } from '../../helpers/git-env.js';
import { fakeHost } from '../../helpers/host.js';
import { useRegistry } from '../../../src/commands/registry.js';
import { emptyRemote, githubAlias, initWorkspace, registryEntry, registryRemote, sharedBrainFiles, sharedRemote } from '../../helpers/remotes.js';
import type { RegistryEntry } from '../../../src/schemas/registry.js';
import { git } from '../../helpers/workspace.js';
import { setPin } from '../../../src/workspace/mesh-edit.js';

const exists = (p: string) => stat(p).then(() => true, () => false);
const commits = async (root: string) => Number((await git(root, 'rev-list', '--count', 'HEAD')).trim());

async function setup() {
  await isolateGit();
  const ws = await initWorkspace();
  const url = await sharedRemote(ws.base, 'brain-sre');
  return { ...ws, url };
}
const mount = (root: string, ...args: string[]) => run(['mount', ...args, '--json'], root);

describe('mount', () => {
  it('mount read', async () => {
    const { root, url, remote } = await setup();
    const before = await commits(root);
    const r = await mount(root, url);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ id: 'brain-sre', url, mode: 'read', path: 'brains/brain-sre', pushed: true });
    expect(await exists(join(root, 'brains', 'brain-sre', 'brain.yaml'))).toBe(true);
    expect(await read(root, 'mesh.yaml')).toContain(`  - id: brain-sre\n    url: ${url}\n    mode: read\n`);
    expect(await read(root, '.gitignore')).toContain('brains/brain-sre/\n');
    expect(await read(root, 'AGENTS.md')).toContain('| `brain-sre` | read | yes | The brain-sre brain. |');
    expect(await commits(root)).toBe(before + 1);
    expect((await git(root, 'show', '--name-only', '--format=%s', 'HEAD')).trim().split('\n')).toEqual(['Mount brain-sre (read)', '', '.gitignore', 'AGENTS.md', 'mesh.yaml']);
    expect((await git(remote, 'rev-parse', 'main')).trim()).toBe((await git(root, 'rev-parse', 'HEAD')).trim());
    const doctor = await run(['doctor', '--json'], root);
    expect(doctor.json().data.counts.errors, doctor.out).toBe(0);
  });

  it('the reported commit is the pushed one', async () => {
    const { root, url, remote } = await setup();
    const other = join(await tempDir('bm other '), 'w');
    await git(join(other, '..'), 'clone', '-q', remote, 'w');
    await writeTree(other, { 'tools/other.ts': 'export {};\n' });
    await git(other, 'add', '-A');
    await git(other, 'commit', '-q', '--no-verify', '-m', 'from the other machine');
    await git(other, 'push', '-q');
    const r = await mount(root, url);
    expect(r.code, r.out).toBe(0);
    const headNow = (await git(root, 'rev-parse', 'HEAD')).trim();
    expect(r.json().data.commit).toBe(headNow);
    expect((await git(remote, 'rev-parse', 'main')).trim()).toBe(headNow);
  });

  it('mount refuses collisions', async () => {
    const { root, url } = await setup();
    expect((await mount(root, url)).code).toBe(0);
    const mesh = await read(root, 'mesh.yaml');
    const n = await commits(root);
    const again = await mount(root, url);
    expect(again.json().error.code).toBe('E_MOUNT_EXISTS');
    expect(await read(root, 'mesh.yaml')).toBe(mesh);
    expect(await commits(root)).toBe(n);
  });

  it('contribute needs push rights', async () => {
    const { root, url } = await setup();
    const gh = 'https://github.com/acme/brain-sre.git';
    const readOnly = fakeHost({ permissions: { 'acme/brain-sre': 'read' } });
    const refused = await run(['mount', gh, '--mode', 'contribute', '--json'], root, commandsFor(readOnly));
    expect(refused.json().error.code).toBe('E_NO_PUSH_RIGHTS');
    expect(readOnly.calls).toEqual(['permission acme/brain-sre']);
    expect(await exists(join(root, 'brains', 'brain-sre'))).toBe(false);
    expect(await read(root, 'mesh.yaml')).not.toContain('brain-sre');

    const offline = fakeHost({ failWith: new CliError('E_OFFLINE', 'cannot reach github.com') });
    const off = await run(['mount', gh, '--mode', 'contribute', '--json'], root, commandsFor(offline));
    expect(off.json().error).toMatchObject({ code: 'E_OFFLINE', message: expect.stringContaining('--mode read') });

    const local = await mount(root, url, '--mode', 'contribute');
    expect(local.code, local.out).toBe(0);
    expect(local.json().warnings.map((w: { code: string }) => w.code)).toContain('W_PUSH_RIGHTS_UNCHECKED');
    expect(await read(root, 'mesh.yaml')).toContain('    mode: contribute\n');
  });

  it('mount rejects an unknown mode', async () => {
    const { root, url } = await setup();
    expect((await mount(root, url, '--mode', 'write')).json().error.code).toBe('E_USAGE');
  });
});

describe('mount <id>', () => {
  const GH = 'https://github.com/acme/brain-sre.git';
  async function withRegistry(opts: { use?: boolean } = {}) {
    const base = await tempDir('bm mount id ');
    await isolateGit({ extra: githubAlias(base) });
    const ws = await initWorkspace(base);
    await sharedRemote(base, 'brain-sre');
    const registry = await registryRemote(base, 'registry', [registryEntry('brain-sre')]);
    if (opts.use !== false) await useRegistry(ws.root, registry);
    return ws;
  }

  it('mounts a registered brain by id', async () => {
    const { root } = await withRegistry();
    const r = await mount(root, 'brain-sre');
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ id: 'brain-sre', url: GH, mode: 'read', registered: true });
    expect(await read(root, 'mesh.yaml')).toContain(`  - id: brain-sre
    url: ${GH}
    mode: read
`);
    expect(await exists(join(root, 'brains', 'brain-sre', 'brain.yaml'))).toBe(true);
  });

  it('a url is not registered', async () => {
    const { root } = await withRegistry();
    const r = await mount(root, GH);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data.registered).toBe(false);
  });

  it('contribute needs push rights', async () => {
    const { root } = await withRegistry();
    const readOnly = fakeHost({ permissions: { 'acme/brain-sre': 'read' } });
    const refused = await run(['mount', 'brain-sre', '--mode', 'contribute', '--json'], root, commandsFor(readOnly));
    expect(refused.json().error.code).toBe('E_NO_PUSH_RIGHTS');
    expect(await exists(join(root, 'brains', 'brain-sre'))).toBe(false);
  });

  it('an unknown id is E_NOT_REGISTERED and writes nothing', async () => {
    const { root } = await withRegistry();
    const mesh = await read(root, 'mesh.yaml');
    const r = await mount(root, 'brain-nope');
    expect(r.json().error).toMatchObject({ code: 'E_NOT_REGISTERED', message: expect.stringContaining('registry list') });
    expect(await read(root, 'mesh.yaml')).toBe(mesh);
    expect(await exists(join(root, 'brains', 'brain-nope'))).toBe(false);
  });

  it('an id with no registry is E_NO_REGISTRY', async () => {
    const { root } = await withRegistry({ use: false });
    const r = await mount(root, 'brain-sre');
    expect(r.json().error.code).toBe('E_NO_REGISTRY');
    expect(r.json().error.message).toContain('./brain-sre');
    expect(await exists(join(root, 'brains', 'brain-sre'))).toBe(false);
  });

  it('a bare folder name is an id; ./name is the folder', async () => {
    const { root, base } = await withRegistry();
    await sharedRemote(base, 'brain-x');
    await git(root, 'clone', '-q', '--bare', join(base, 'brain-x.git'), 'brain-x');
    const bare = await mount(root, 'brain-x');
    expect(bare.json().error.code).toBe('E_NOT_REGISTERED');
    const rel = await mount(root, './brain-x');
    expect(rel.code, rel.out).toBe(0);
    expect(rel.json().data).toMatchObject({ id: 'brain-x', registered: false });
  });
});

describe('the links_to offer', () => {
  const PLATFORM = 'https://github.com/acme/brain-platform.git';
  const HANDBOOK = 'https://github.com/acme/brain-handbook.git';
  const codes = (r: { json: () => { warnings: { code: string }[] } }) => r.json().warnings.map((w) => w.code);
  /** brain-platform links to brain-handbook, brain-nope, brain-sre and personal; the registry holds brain-handbook and brain-sre. */
  async function offer(opts: { use?: boolean; entries?: RegistryEntry[]; mountSre?: boolean } = {}) {
    const base = await tempDir('bm offer ');
    await isolateGit({ extra: githubAlias(base) });
    const ws = await initWorkspace(base);
    await sharedRemote(base, 'brain-sre');
    await sharedRemote(base, 'brain-handbook');
    await sharedRemote(base, 'brain-platform', sharedBrainFiles('brain-platform', undefined, ['brain-handbook', 'brain-nope', 'brain-sre', 'personal']));
    const registry = await registryRemote(base, 'registry', opts.entries ?? [registryEntry('brain-handbook'), registryEntry('brain-sre')]);
    if (opts.use !== false) await useRegistry(ws.root, registry);
    if (opts.mountSre !== false) {
      const sre = await mount(ws.root, 'https://github.com/acme/brain-sre.git');
      expect(sre.code, sre.out).toBe(0);
    }
    return { ...ws, registry };
  }

  it('offers the linked brains that are not mounted', async () => {
    const { root } = await offer();
    const r = await mount(root, PLATFORM);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data.linked).toEqual([
      { id: 'brain-handbook', url: HANDBOOK, description: 'The brain-handbook brain.', registered: true },
      { id: 'brain-nope', url: null, description: null, registered: false },
    ]);
    expect((await run(['unmount', 'brain-platform', '--json'], root)).code).toBe(0);
    const text = await run(['mount', PLATFORM], root);
    expect(text.code, text.out).toBe(0);
    expect(text.out).toContain('Mount with: brain-mesh mount brain-handbook');
    expect(text.out).toContain('Not found in a registry: brain-nope');
  });

  it('accepting mounts it read-only', async () => {
    const { root } = await offer();
    expect((await mount(root, PLATFORM)).json().data.linked[0].id).toBe('brain-handbook');
    const r = await mount(root, 'brain-handbook');
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ id: 'brain-handbook', url: HANDBOOK, mode: 'read', registered: true });
    expect(await read(root, 'mesh.yaml')).toContain(`  - id: brain-handbook\n    url: ${HANDBOOK}\n    mode: read\n`);
  });

  it('no registry: unregistered, no warning', async () => {
    const { root } = await offer({ use: false });
    const r = await mount(root, PLATFORM);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data.linked.map((b: { id: string; registered: boolean }) => [b.id, b.registered])).toEqual([['brain-handbook', false], ['brain-nope', false]]);
    expect(r.json().warnings).toEqual([]);
  });

  it('an unreachable registry warns and still mounts', async () => {
    const { root, registry } = await offer();
    await rm(registry, { recursive: true, force: true });
    await rm(join(root, '.mesh', 'registry'), { recursive: true, force: true });
    const r = await mount(root, PLATFORM);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data.pushed).toBe(true);
    expect(r.json().data.linked.every((b: { registered: boolean }) => !b.registered)).toBe(true);
    expect(codes(r)).toContain('W_LINKED_UNRESOLVED');
  });

  it('a stale registry still resolves the offer', async () => {
    const { root, registry } = await offer();
    expect((await run(['registry', 'list', '--json'], root)).code).toBe(0);
    await rename(registry, `${registry}-gone`);
    const r = await mount(root, PLATFORM);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data.linked[0]).toMatchObject({ id: 'brain-handbook', registered: true });
    expect(codes(r)).toContain('W_REGISTRY_STALE');
  });

  it('mounting by id with a stale registry fetches it once', async () => {
    const { root, registry } = await offer({ entries: [registryEntry('brain-handbook'), registryEntry('brain-sre'), registryEntry('brain-platform')] });
    await rename(registry, `${registry}-gone`);
    const r = await mount(root, 'brain-platform');
    expect(r.code, r.out).toBe(0);
    expect(r.json().data.linked[0]).toMatchObject({ id: 'brain-handbook', registered: true });
    expect(codes(r).filter((c) => c === 'W_REGISTRY_STALE')).toHaveLength(1);
  });

  it('an invalid entry is offered unregistered', async () => {
    const { root } = await offer({ entries: [registryEntry('brain-handbook', { url: 'not a url' }), registryEntry('brain-sre')] });
    const r = await mount(root, PLATFORM);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data.linked[0]).toEqual({ id: 'brain-handbook', url: null, description: null, registered: false });
    expect(codes(r)).toContain('W_REGISTRY_ENTRY_INVALID');
  });

  it('a contribute mount offers read mounts', async () => {
    const { root } = await offer();
    const host = fakeHost({ permissions: { 'acme/brain-platform': 'write' } });
    const r = await run(['mount', PLATFORM, '--mode', 'contribute'], root, commandsFor(host));
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('Mount with: brain-mesh mount brain-handbook');
    expect(r.out).not.toContain('--mode');
  });

  it('no links_to: linked is [] and the registry is not fetched', async () => {
    const { root } = await offer({ mountSre: false });
    await rm(join(root, '.mesh', 'registry'), { recursive: true, force: true });
    const r = await mount(root, 'https://github.com/acme/brain-sre.git');
    expect(r.code, r.out).toBe(0);
    expect(r.json().data.linked).toEqual([]);
    expect(await exists(join(root, '.mesh', 'registry'))).toBe(false);
  });
});

describe('a failure after the clone', () => {
  const failingHook = async (root: string) => {
    const hooks = await tempDir('bm hooks ');
    await writeTree(hooks, { 'pre-commit': '#!/bin/sh\necho refused >&2\nexit 1\n' });
    await chmod(join(hooks, 'pre-commit'), 0o755);
    await git(root, 'config', 'core.hooksPath', hooks);
  };
  const snapshot = async (root: string) => ({
    mesh: await read(root, 'mesh.yaml'),
    agents: await read(root, 'AGENTS.md'),
    ignore: await read(root, '.gitignore'),
    // gitignored, so `git status` can't see it; a stale record makes a later `upgrade` call AGENTS.md hand-edited
    record: await read(root, '.mesh/render.json').catch(() => null),
  });

  it('a failed commit leaves no trace', async () => {
    const { root, url } = await setup();
    await failingHook(root);
    const before = await snapshot(root);
    const n = await commits(root);
    const r = await mount(root, url);
    expect(r.json().error).toMatchObject({ code: 'E_GIT', message: expect.stringContaining('nothing was mounted') });
    expect(await snapshot(root)).toEqual(before);
    expect((await git(root, 'status', '--porcelain')).trim()).toBe('');
    expect(await exists(join(root, 'brains', 'brain-sre'))).toBe(false);
    expect(await commits(root)).toBe(n);
  });

  it('a failed commit removes a render record that was not there before', async () => {
    const { root, url } = await setup();
    await failingHook(root);
    await rm(join(root, '.mesh', 'render.json'));
    expect((await mount(root, url)).json().error.code).toBe('E_GIT');
    expect(await exists(join(root, '.mesh', 'render.json'))).toBe(false);
  });

  it('a failed commit removes config files the render created', async () => {
    const { root, url } = await setup();
    await failingHook(root);
    await rm(join(root, 'AGENTS.md'));
    const before = (await git(root, 'status', '--porcelain')).trim();
    expect((await mount(root, url)).json().error.code).toBe('E_GIT');
    expect(await exists(join(root, 'AGENTS.md'))).toBe(false);
    expect((await git(root, 'status', '--porcelain')).trim()).toBe(before);
  });

  it("a failed commit leaves the user's other staged files staged", async () => {
    const { root, url } = await setup();
    await failingHook(root);
    await writeTree(root, { 'tools/mine.ts': 'export {};\n' });
    await git(root, 'add', 'tools/mine.ts');
    const r = await mount(root, url);
    expect(r.json().error.code).toBe('E_GIT');
    expect((await git(root, 'status', '--porcelain')).trimEnd()).toBe('A  tools/mine.ts');
  });

  it('a failed push keeps the local commit and says so', async () => {
    const { root, url, remote } = await setup();
    await writeTree(remote, { 'hooks/pre-receive': '#!/bin/sh\nexit 1\n' });
    await chmod(join(remote, 'hooks', 'pre-receive'), 0o755);
    const n = await commits(root);
    const r = await mount(root, url);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ id: 'brain-sre', pushed: false });
    expect(r.json().warnings.map((w: { code: string }) => w.code)).toContain('W_PUSH_FAILED');
    expect(await commits(root)).toBe(n + 1);
    expect(await exists(join(root, 'brains', 'brain-sre', 'brain.yaml'))).toBe(true);
  });
});

describe('an unreachable url', () => {
  it('is E_GIT and leaves no trace', async () => {
    const { root, base } = await setup();
    const mesh = await read(root, 'mesh.yaml');
    const r = await mount(root, join(base, 'missing.git'));
    expect(r.json().error.code).toBe('E_GIT');
    expect(await exists(join(root, 'brains', 'missing'))).toBe(false);
    expect(await read(root, 'mesh.yaml')).toBe(mesh);
  });
});

describe('a failed cleanup', () => {
  // POSIX refuses to remove a folder from a read-only parent; Windows refuses one that is a process's working directory.
  it.skipIf(process.platform !== 'win32' && process.getuid?.() === 0)('keeps the first error', async () => {
    const parent = await tempDir('bm cleanup ');
    const dir = join(parent, 'brains', 'x');
    await writeTree(dir, { 'a.txt': 'a' });
    let holder: ChildProcess | undefined;
    if (process.platform === 'win32') {
      holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { cwd: dir, stdio: 'ignore' });
      await new Promise((resolve) => setTimeout(resolve, 500));
    } else await chmod(join(parent, 'brains'), 0o555);
    try {
      const first = new CliError('E_NOT_A_BRAIN', 'url is not a brain', 1);
      const out = await removeOrSay(dir, 'brains/x/', first);
      expect(out).toBeInstanceOf(CliError);
      const err = out as CliError;
      expect(err.code).toBe('E_NOT_A_BRAIN');
      expect(err.exitCode).toBe(1);
      expect(err.message.startsWith('url is not a brain; brains/x/ could not be removed (')).toBe(true);
      expect(err.message.endsWith('), delete it by hand')).toBe(true);
      const plain = (await removeOrSay(dir, 'brains/x/', new Error(['boom', 'second line'].join(String.fromCharCode(10))))) as CliError;
      expect(plain).toMatchObject({ code: 'E_INTERNAL', exitCode: 1 });
      expect(plain.message.startsWith('boom; brains/x/ could not be removed (')).toBe(true);
    } finally {
      holder?.kill();
      if (process.platform !== 'win32') await chmod(join(parent, 'brains'), 0o755);
    }
  });

  it('returns the error unchanged when the folder goes', async () => {
    const parent = await tempDir('bm cleanup ');
    const dir = join(parent, 'x');
    await writeTree(dir, { 'a.txt': 'a\n' });
    const first = new CliError('E_GIT', 'could not clone');
    expect(await removeOrSay(dir, 'brains/x/', first)).toBe(first);
    expect(await exists(dir)).toBe(false);
  });
});

describe('after another clone upgraded', () => {
  it('commands that render refuse with the old CLI', async () => {
    const { root, url, base } = await setup();
    expect((await mount(root, url)).code).toBe(0);
    await setPin(root, '9.9.9');
    await git(root, 'commit', '-q', '-am', 'Upgrade brain-mesh');
    const sha = (await git(root, 'rev-parse', 'HEAD')).trim();
    const mesh = await read(root, 'mesh.yaml');
    const agents = await read(root, 'AGENTS.md');
    const other = await sharedRemote(base, 'brain-ops');
    for (const args of [['mount', other], ['unmount', 'brain-sre'], ['brain', 'new', 'brain-ideas', '--description', 'Ideas.'], ['brain', 'publish', 'brain-sre', other]]) {
      const r = await run([...args, '--json'], root);
      expect(r.json().error, args.join(' ')).toMatchObject({ code: 'E_PIN_MISMATCH', message: expect.stringContaining('npx -y brain-mesh-ai-workspace@9.9.9 init') });
    }
    expect(await read(root, 'mesh.yaml')).toBe(mesh);
    expect(await read(root, 'AGENTS.md')).toBe(agents);
    expect((await git(root, 'rev-parse', 'HEAD')).trim()).toBe(sha);
    expect(await exists(join(root, 'brains', 'brain-ops'))).toBe(false);
    expect(await exists(join(root, 'brains', 'brain-sre'))).toBe(true);
  });
});

describe('uncommitted workspace config', () => {
  const append = async (root: string, file: string, text: string) => write(root, file, (await read(root, file)) + text);

  it('a mesh.yaml edit blocks mount before anything changes', async () => {
    const { root, url } = await setup();
    await append(root, 'mesh.yaml', '# mine\n');
    const log = await git(root, 'log', '--format=%H');
    const r = await mount(root, url);
    expect(r.code).toBe(1);
    expect(r.json().error).toMatchObject({ code: 'E_WORKSPACE_DIRTY', message: expect.stringContaining('mesh.yaml has uncommitted changes, and mount commits it') });
    expect(await exists(join(root, 'brains', 'brain-sre'))).toBe(false);
    expect(await git(root, 'log', '--format=%H')).toBe(log);
  });

  it('a hand-edited AGENTS.md does not block', async () => {
    const { root, url } = await setup();
    await append(root, 'AGENTS.md', 'my own line\n');
    const r = await mount(root, url);
    expect(r.code, r.out).toBe(0);
  });

  it('a local skill picked up by sync does not block mount', async () => {
    const { root, url } = await setup();
    await writeTree(root, { '.local/skills/my-skill/SKILL.md': '---\nname: my-skill\ndescription: My skill. Use when I say so.\n---\n# Mine\n' });
    expect((await run(['sync', '--json'], root)).code).toBe(0);
    expect(await read(root, '.gitignore')).toContain('.claude/skills/my-skill/');
    expect((await git(root, 'status', '--porcelain', '--', '.gitignore')).trim()).toBe('M .gitignore');
    const r = await mount(root, url);
    expect(r.code, r.out).toBe(0);
    expect((await git(root, 'show', '--name-only', '--format=%s', 'HEAD')).trim().split('\n')).toEqual(['Mount brain-sre (read)', '', '.gitignore', 'AGENTS.md', 'mesh.yaml']);
    expect(await read(root, '.gitignore')).toContain('.claude/skills/my-skill/');
  });

  it('a line added outside the managed block still blocks', async () => {
    const { root, url } = await setup();
    await append(root, '.gitignore', 'my-own-dir/\n');
    const r = await mount(root, url);
    expect(r.code).toBe(1);
    expect(r.json().error).toMatchObject({ code: 'E_WORKSPACE_DIRTY', message: expect.stringContaining('.gitignore has uncommitted changes, and mount commits it') });
    expect(await exists(join(root, 'brains', 'brain-sre'))).toBe(false);
  });

  it('a failed mount leaves a hand-formatted mesh.yaml as it was', async () => {
    const { root, url, base } = await setup();
    expect((await mount(root, url)).code).toBe(0);
    const mesh = await read(root, 'mesh.yaml');
    const hand = mesh.replace(/^( {2})/gm, '');
    expect(hand).not.toBe(mesh);
    await write(root, 'mesh.yaml', hand);
    await git(root, 'commit', '-q', '-am', 'hand formatted');
    await write(root, '.mesh/render.json', '{"version":2,"brain_mesh":"9.0.0","files":[]}');
    const other = await sharedRemote(base, 'brain-ops');
    const r = await mount(root, other);
    expect(r.code).toBe(1);
    expect(r.json().error.code).toBe('E_DOWNGRADE');
    expect(await read(root, 'mesh.yaml')).toBe(hand);
    expect((await git(root, 'status', '--porcelain', '--', 'mesh.yaml')).trim()).toBe('');
    expect(await exists(join(root, 'brains', 'brain-ops'))).toBe(false);
  });

  it('unmount, brain new and brain publish refuse an edited mesh.yaml', async () => {
    const { root, url, base } = await setup();
    expect((await mount(root, url)).code).toBe(0);
    expect((await run(['brain', 'new', 'brain-ideas', '--description', 'Ideas.', '--json'], root)).code).toBe(0);
    const empty = await emptyRemote(base, 'brain-ideas');
    await append(root, 'mesh.yaml', '# mine\n');
    const log = await git(root, 'log', '--format=%H');
    const cases: [string, string[]][] = [
      ['unmount', ['unmount', 'brain-sre']],
      ['brain new', ['brain', 'new', 'brain-other', '--description', 'Other.']],
      ['brain publish', ['brain', 'publish', 'brain-ideas', empty]],
    ];
    for (const [name, args] of cases) {
      const r = await run([...args, '--json'], root);
      expect(r.json().error, name).toMatchObject({ code: 'E_WORKSPACE_DIRTY', message: expect.stringContaining(`and ${name} commits it`) });
    }
    expect(await exists(join(root, 'brains', 'brain-sre'))).toBe(true);
    expect(await exists(join(root, 'brains', 'brain-other'))).toBe(false);
    expect(await git(root, 'log', '--format=%H')).toBe(log);
  });
});

describe('mounts', () => {
  it('mounts', async () => {
    const { root, url } = await setup();
    await mount(root, url);
    const mesh = await read(root, 'mesh.yaml');
    await write(root, 'mesh.yaml', mesh + '  - id: brain-gone\n    url: /srv/brain-gone.git\n    mode: read\n  - id: brain-local\n    mode: contribute\n');
    const r = await run(['mounts', '--json'], root);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data.brains).toEqual([
      { id: 'personal', type: 'personal', mode: 'personal', url: null, published: false, path: 'brains/personal', cloned: true, description: 'Personal notes of octo-user.' },
      { id: 'brain-sre', type: 'shared', mode: 'read', url, published: true, path: 'brains/brain-sre', cloned: true, description: 'The brain-sre brain.' },
      { id: 'brain-gone', type: 'shared', mode: 'read', url: '/srv/brain-gone.git', published: true, path: 'brains/brain-gone', cloned: false, description: null },
      { id: 'brain-local', type: 'shared', mode: 'contribute', url: null, published: false, path: 'brains/brain-local', cloned: false, description: null },
    ]);
  });
});

describe('unmount', () => {
  it('unmount', async () => {
    const { root, url } = await setup();
    await mount(root, url);
    const r = await run(['unmount', 'brain-sre', '--json'], root);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ id: 'brain-sre', removed: true, pushed: true });
    expect(await exists(join(root, 'brains', 'brain-sre'))).toBe(false);
    expect(await read(root, 'mesh.yaml')).not.toContain('brain-sre');
    expect(await read(root, '.gitignore')).not.toContain('brains/brain-sre/');
    expect((await git(root, 'log', '-1', '--format=%s')).trim()).toBe('Unmount brain-sre');
    expect((await git(root, 'status', '--porcelain')).trim()).toBe('');
  });

  it('unmount protects work', async () => {
    const { root, url } = await setup();
    await mount(root, url);
    const clone = join(root, 'brains', 'brain-sre');

    await writeTree(clone, { 'notes/draft.md': '# Draft\n' });
    const dirty = await run(['unmount', 'brain-sre', '--json'], root);
    expect(dirty.json().error.code).toBe('E_MOUNT_DIRTY');
    expect(await exists(join(clone, 'notes', 'draft.md'))).toBe(true);
    await git(clone, 'add', '-A');
    await git(clone, 'commit', '-q', '-m', 'local');
    const ahead = await run(['unmount', 'brain-sre', '--json'], root);
    expect(ahead.json().error.code).toBe('E_MOUNT_DIRTY');
    expect(await read(root, 'mesh.yaml')).toContain('brain-sre');

    const forced = await run(['unmount', 'brain-sre', '--force', '--json'], root);
    expect(forced.code, forced.out).toBe(0);
    expect(await exists(clone)).toBe(false);
  });

  it('protects detached-HEAD commits', async () => {
    const { root, url } = await setup();
    await mount(root, url);
    const clone = join(root, 'brains', 'brain-sre');
    await git(clone, 'checkout', '--detach', 'HEAD');
    await writeTree(clone, { 'areas/ci/detached-work.md': '---\ntype: note\nsummary: Detached work\nupdated: 2026-12-23\n---\n' });
    await git(clone, 'add', '-A');
    await git(clone, 'commit', '-q', '-m', 'detached work');
    const r = await run(['unmount', 'brain-sre', '--json'], root);
    expect(r.json().error).toMatchObject({ code: 'E_MOUNT_DIRTY', message: expect.stringContaining('no remote branch') });
    expect(await exists(clone)).toBe(true);
  });

  it('unmounts a clone whose HEAD is unborn', async () => {
    const { root, url } = await setup();
    await mount(root, url);
    const clone = join(root, 'brains', 'brain-sre');
    // Reset to an unborn HEAD: no commits on any branch.
    await git(clone, 'checkout', '--orphan', 'empty');
    await git(clone, 'rm', '-rf', '--cached', '.');
    await git(clone, 'clean', '-fdq');
    const r = await run(['unmount', 'brain-sre', '--json'], root);
    // An empty clone holds no unpushed work; unmount must not fail on "ambiguous argument 'HEAD'".
    expect(r.code, r.out).toBe(0);
    expect(await exists(clone)).toBe(false);
  });

  it('untracked files count even when git hides them', async () => {
    const { root, url } = await setup();
    await mount(root, url);
    const clone = join(root, 'brains', 'brain-sre');
    await git(clone, 'config', 'status.showUntrackedFiles', 'no');
    await writeTree(clone, { 'notes/draft.md': '# Draft\n' });
    const r = await run(['unmount', 'brain-sre', '--json'], root);
    expect(r.json().error).toMatchObject({ code: 'E_MOUNT_DIRTY', message: expect.stringContaining('has uncommitted changes') });
    expect(await exists(join(clone, 'notes', 'draft.md'))).toBe(true);
  });

  async function stashed() {
    const { root, url } = await setup();
    await mount(root, url);
    const clone = join(root, 'brains', 'brain-sre');
    await write(clone, 'brain.yaml', (await read(clone, 'brain.yaml')) + '# local edit\n');
    await git(clone, 'stash');
    expect((await git(clone, 'status', '--porcelain')).trim()).toBe('');
    return { root, clone };
  }

  it('a stash counts as unsaved work', async () => {
    const { root, clone } = await stashed();
    const r = await run(['unmount', 'brain-sre', '--json'], root);
    expect(r.json().error).toMatchObject({ code: 'E_MOUNT_DIRTY', message: expect.stringContaining('brains/brain-sre/ has stashed changes') });
    expect((await git(clone, 'stash', 'list')).trim().split('\n')).toHaveLength(1);
  });

  it('--force still unmounts', async () => {
    const { root } = await stashed();
    const r = await run(['unmount', 'brain-sre', '--force', '--json'], root);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ removed: true });
  });

  it('unmount protects an unpublished brain', async () => {
    const { root } = await setup();
    const mesh = await read(root, 'mesh.yaml');
    await write(root, 'mesh.yaml', mesh.replace('mounts: []', 'mounts:\n  - id: brain-local\n    mode: contribute'));
    await git(root, 'commit', '-q', '-am', 'mount brain-local');
    await writeTree(join(root, 'brains', 'brain-local'), { 'brain.yaml': 'x\n' });
    await git(join(root, 'brains', 'brain-local'), 'init', '-q');
    const r = await run(['unmount', 'brain-local', '--json'], root);
    expect(r.json().error).toMatchObject({ code: 'E_MOUNT_DIRTY', message: expect.stringContaining('only copy') });
    expect(await exists(join(root, 'brains', 'brain-local', 'brain.yaml'))).toBe(true);
    expect((await run(['unmount', 'brain-local', '--force', '--json'], root)).code).toBe(0);
  });

  it('unmount unknown id', async () => {
    const { root } = await setup();
    expect((await run(['unmount', 'brain-nope', '--json'], root)).json().error.code).toBe('E_UNKNOWN_BRAIN');
    expect((await run(['unmount', 'personal', '--json'], root)).json().error.code).toBe('E_UNKNOWN_BRAIN');
  });

  it('refuses to unmount personal', async () => {
    const { root } = await setup();
    // A hand-edited mesh.yaml can list the reserved id as a mount; unmount must still refuse it.
    const mesh = await read(root, 'mesh.yaml');
    await write(root, 'mesh.yaml', mesh.replace('mounts: []', 'mounts:\n  - id: personal\n    mode: contribute'));
    await git(root, 'commit', '-q', '-am', 'mount personal');
    const r = await run(['unmount', 'personal', '--force', '--json'], root);
    expect(r.json().error).toMatchObject({ code: 'E_USAGE', message: expect.stringContaining('personal') });
    expect(await exists(join(root, 'brains', 'personal'))).toBe(true);
    expect(await read(root, 'mesh.yaml')).toContain('id: personal');
  });
});
