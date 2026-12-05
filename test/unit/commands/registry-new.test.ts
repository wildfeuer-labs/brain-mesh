import { describe, expect, it } from 'vitest';
import { registryNewCommand } from '../../../src/commands/registry.js';
import { read, run } from '../../helpers/cli.js';
import { tempDir } from '../../helpers/fixtures.js';
import { fakeHost, type FakeHostOptions } from '../../helpers/host.js';
import { isolateGit } from '../../helpers/git-env.js';
import { emptyRemote, githubAlias, initWorkspace, sharedRemote } from '../../helpers/remotes.js';
import { setPin } from '../../../src/workspace/mesh-edit.js';
import { CliError } from '../../../src/output.js';
import { git } from '../../helpers/workspace.js';

const URL = 'https://github.com/acme/registry.git';

async function setup(host: FakeHostOptions = { permissions: { 'acme/registry': 'admin' } }) {
  const base = await tempDir('bm regnew ');
  await isolateGit({ extra: githubAlias(base) });
  const bare = await emptyRemote(base, 'registry');
  const h = fakeHost(host);
  const cmds = [registryNewCommand({ host: h })];
  return { base, bare, h, cmds };
}

describe('registry new', () => {
  it('pushes one commit with the files and applies the settings', async () => {
    const { base, bare, h, cmds } = await setup();
    const r = await run(['registry', 'new', URL, '--json'], base, cmds);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ url: URL, settings: 'applied', used: false, pushed: true });
    expect(r.json().data.commit).toMatch(/^[0-9a-f]{7,40}$/);
    expect((await git(bare, 'rev-list', '--count', 'main')).trim()).toBe('1');
    const files = (await git(bare, 'ls-tree', '-r', '--name-only', 'main')).trim().split('\n').sort();
    expect(files).toEqual(['.github/workflows/registry.yml', 'README.md', 'brains/.gitkeep', 'registry.yaml']);
    expect(h.calls).toEqual(expect.arrayContaining(['settings acme/registry', 'ruleset acme/registry check']));
  });

  it.each([
    ['not admin', { permissions: { 'acme/registry': 'write' as const } }],
    ['settings refused', { permissions: { 'acme/registry': 'admin' as const }, settingsResult: 'forbidden' as const }],
  ])('warns when the settings are skipped: %s', async (_name, opts) => {
    const { base, cmds } = await setup(opts);
    const r = await run(['registry', 'new', URL, '--json'], base, cmds);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data.settings).toBe('skipped');
    const w = r.json().warnings.find((x: { code: string }) => x.code === 'W_REGISTRY_SETTINGS_SKIPPED');
    expect(w.message).toContain('allow auto-merge');
    expect(w.message).toContain('require a pull request');
    expect(w.message).toContain('`check`');
  });

  it.each([
    ['the permission call fails', new CliError('E_OFFLINE', 'no network'), 0],
    ['the ruleset call fails', new CliError('E_HOST', 'GitHub answered 422: Validation Failed'), 2],
  ])('keeps going when %s after the push', async (_name, err, failAfter) => {
    const { base, bare, cmds } = await setup({ permissions: { 'acme/registry': 'admin' }, failWith: err, failAfter });
    const r = await run(['registry', 'new', URL, '--json'], base, cmds);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ settings: 'skipped', pushed: true });
    expect((await git(bare, 'rev-list', '--count', 'main')).trim()).toBe('1');
    const w = r.json().warnings.find((x: { code: string }) => x.code === 'W_REGISTRY_SETTINGS_SKIPPED');
    expect(w.message).toContain(err.message);
    expect(w.message).toContain('allow auto-merge');
  });

  it('inside a workspace a failing settings call still sets registry: in mesh.yaml', async () => {
    const base = await tempDir('bm regnew ');
    await isolateGit({ extra: githubAlias(base) });
    const ws = await initWorkspace(base);
    const bare = await emptyRemote(base, 'registry');
    const h = fakeHost({ failWith: new CliError('E_GH_AUTH', 'gh is not logged in') });
    const r = await run(['registry', 'new', URL, '--json'], ws.root, [registryNewCommand({ host: h })]);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ used: true, settings: 'skipped' });
    expect((await git(bare, 'rev-list', '--count', 'main')).trim()).toBe('1');
    expect(await read(ws.root, 'mesh.yaml')).toContain(`registry: ${URL}`);
    expect(r.json().warnings.map((w: { code: string }) => w.code)).toContain('W_REGISTRY_SETTINGS_SKIPPED');
  });

  it('refuses a remote that has commits', async () => {
    const base = await tempDir('bm regnew ');
    await isolateGit({ extra: githubAlias(base) });
    await sharedRemote(base, 'registry');
    const r = await run(['registry', 'new', URL, '--json'], base, [registryNewCommand({ host: fakeHost() })]);
    expect(r.json().error.code).toBe('E_REMOTE_NOT_EMPTY');
  });

  it('inside a workspace it sets registry: in mesh.yaml', async () => {
    await isolateGit();
    const ws = await initWorkspace();
    const bare = await emptyRemote(ws.base, 'registry');
    const h = fakeHost();
    const r = await run(['registry', 'new', bare, '--json'], ws.root, [registryNewCommand({ host: h })]);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data.used).toBe(true);
    expect(await read(ws.root, 'mesh.yaml')).toContain(`registry: ${bare}`);
    expect(h.calls).toEqual([]); // not a github url: no settings calls
    expect(r.json().warnings.map((w: { code: string }) => w.code)).toContain('W_REGISTRY_SETTINGS_SKIPPED');
  });

  it("inside a workspace the registry's first commit uses the workspace's git identity", async () => {
    await isolateGit();
    const ws = await initWorkspace();
    await git(ws.root, 'config', 'user.name', 'Workspace Person');
    await git(ws.root, 'config', 'user.email', 'ws@example.invalid');
    const bare = await emptyRemote(ws.base, 'registry');
    const r = await run(['registry', 'new', bare, '--json'], ws.root, [registryNewCommand({ host: fakeHost() })]);
    expect(r.code, r.out).toBe(0);
    expect((await git(bare, 'log', '-1', '--format=%an <%ae>|%cn <%ce>', 'main')).trim()).toBe('Workspace Person <ws@example.invalid>|Workspace Person <ws@example.invalid>');
  });

  it('a workspace problem stops it before anything is pushed', async () => {
    await isolateGit();
    const ws = await initWorkspace();
    const bare = await emptyRemote(ws.base, 'registry');
    await setPin(ws.root, '0.0.1');
    const r = await run(['registry', 'new', bare, '--json'], ws.root, [registryNewCommand({ host: fakeHost() })]);
    expect(r.json().error.code).toBe('E_PIN_MISMATCH');
    expect((await git(bare, 'for-each-ref')).trim()).toBe('');
  });

  it('outside a workspace it only sets up the repo', async () => {
    const { base, cmds } = await setup();
    const r = await run(['registry', 'new', URL, '--json'], base, cmds);
    expect(r.code).toBe(0);
    expect(r.json().data.used).toBe(false);
    expect(r.json().error).toBeUndefined();
  });
});

