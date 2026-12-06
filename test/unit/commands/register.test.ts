import { join } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { commandsFor } from '../../../src/commands/index.js';
import { useRegistry } from '../../../src/commands/registry.js';
import type { Permission } from '../../../src/host/host.js';
import { read, run, write } from '../../helpers/cli.js';
import { tempDir } from '../../helpers/fixtures.js';
import { isolateGit } from '../../helpers/git-env.js';
import { fakeHost, type FakeHostOptions } from '../../helpers/host.js';
import { githubAlias, initWorkspace, registryEntry, registryRemote, sharedRemote } from '../../helpers/remotes.js';
import { git } from '../../helpers/workspace.js';

const REGISTRY = 'https://github.com/acme/registry.git';
const BRAIN = 'https://github.com/acme/brain-sre.git';
const BRANCH = 'mesh/octo-user/register-brain-sre';

async function setup(o: { permission?: Permission; host?: FakeHostOptions; registry?: boolean; entries?: ReturnType<typeof registryEntry>[]; mountBrain?: boolean } = {}) {
  const base = await tempDir('bm register ');
  await isolateGit({ extra: githubAlias(base) });
  const ws = await initWorkspace(base);
  const bare = await registryRemote(base, 'registry', o.entries ?? []);
  const brainBare = await sharedRemote(base, 'brain-sre');
  if (o.registry !== false) await useRegistry(ws.root, REGISTRY);
  const host = fakeHost({ permissions: { 'acme/brain-sre': o.permission ?? 'maintain' }, ...o.host });
  const cmds = commandsFor(host, async () => {});
  if (o.mountBrain !== false) expect((await run(['mount', BRAIN, '--json'], ws.root, cmds)).code).toBe(0);
  const register = (...args: string[]) => run(['register', 'brain-sre', ...args, '--json'], ws.root, cmds);
  return { ...ws, base, bare, brainBare, host, cmds, register };
}

const branches = async (bare: string) => (await git(bare, 'for-each-ref', '--format=%(refname:short)', 'refs/heads')).split('\n').sort();
const cloneBranch = async (base: string, bare: string, branch: string) => {
  const dir = join(await tempDir('bm reg clone '), 'c');
  await git(base, 'clone', '-q', bare, dir);
  await git(dir, 'checkout', '-q', branch);
  return dir;
};
const sre = registryEntry('brain-sre', { name: 'brain-sre' });

describe('register', () => {
  it('opens one PR adding brains/brain-sre.yaml, which registry check accepts for auto-merge', async () => {
    const { base, bare, host, register, cmds } = await setup();
    const r = await register();
    expect(r.code, r.out).toBe(0);
    expect(r.json().data.status).toBe('opened');
    expect(host.prs).toHaveLength(1);
    expect(host.prs[0]).toMatchObject({ head: BRANCH, base: 'main', title: 'Register brain-sre' });
    expect(host.prs[0]!.repo).toEqual({ owner: 'acme', name: 'registry' });
    expect(await git(bare, 'diff', '--name-status', `main..${BRANCH}`)).toBe('A\tbrains/brain-sre.yaml');
    const dir = await cloneBranch(base, bare, BRANCH);
    expect(parse(await read(dir, 'brains/brain-sre.yaml'))).toEqual(sre);
    const check = await run(['registry', 'check', '--base', 'main', '--json'], dir, cmds);
    expect(check.json().data.auto_merge).toBe(true);
  });

  it("commits with the workspace's own git identity", async () => {
    const { root, bare, register } = await setup();
    await git(root, 'config', 'user.name', 'Workspace Person');
    await git(root, 'config', 'user.email', 'ws@example.invalid');
    expect((await register()).code).toBe(0);
    expect((await git(bare, 'log', '-1', '--format=%an <%ae>|%cn <%ce>', BRANCH)).trim()).toBe('Workspace Person <ws@example.invalid>|Workspace Person <ws@example.invalid>');
  });

  it('unpushed manifest edits are not registered', async () => {
    const { root, bare, base, register } = await setup();
    await write(join(root, 'brains', 'brain-sre'), 'brain.yaml', (await read(join(root, 'brains', 'brain-sre'), 'brain.yaml')).replace('The brain-sre brain.', 'Local edit.'));
    await git(join(root, 'brains', 'brain-sre'), 'commit', '-q', '-am', 'local');
    expect((await register()).json().data.entry.description).toBe('The brain-sre brain.');
    const dir = await cloneBranch(base, bare, BRANCH);
    expect(parse(await read(dir, 'brains/brain-sre.yaml')).description).toBe('The brain-sre brain.');
  });

  it('refuses write permission without pushing', async () => {
    const { bare, register } = await setup({ permission: 'write' });
    const r = await register();
    expect(r.json().error.code).toBe('E_NOT_MAINTAINER');
    expect(await branches(bare)).toEqual(['main']);
  });

  it('says already registered for the same entry', async () => {
    const { host, register } = await setup({ entries: [sre] });
    const r = await register();
    expect(r.json().data).toMatchObject({ status: 'registered', pr: null });
    expect(host.prs).toHaveLength(0);
  });

  it('is E_ID_TAKEN for the same id at another url', async () => {
    const { register } = await setup({ entries: [registryEntry('brain-sre', { url: 'https://github.com/other/brain-sre.git' })] });
    expect((await register()).json().error.code).toBe('E_ID_TAKEN');
  });

  it('asks for --update when the fields changed, then opens an update PR that is not auto-merged', async () => {
    const { base, bare, host, register, cmds } = await setup({ entries: [registryEntry('brain-sre', { description: 'Old.' })] });
    const r = await register();
    expect(r.json().error.code).toBe('E_USAGE');
    expect(r.json().error.message).toContain('--update');
    const u = await register('--update');
    expect(u.code, u.out).toBe(0);
    expect(host.prs[0]).toMatchObject({ head: 'mesh/octo-user/update-brain-sre', title: 'Update brain-sre' });
    const dir = await cloneBranch(base, bare, 'mesh/octo-user/update-brain-sre');
    const check = await run(['registry', 'check', '--base', 'main', '--json'], dir, cmds);
    expect(check.json().data.auto_merge).toBe(false);
  });

  it('--update on an unregistered id is E_NOT_REGISTERED', async () => {
    const { register } = await setup();
    expect((await register('--update')).json().error.code).toBe('E_NOT_REGISTERED');
  });

  it('reports the pending PR when the branch is already there', async () => {
    const url = 'https://github.com/acme/registry/pull/9';
    const { bare, host, register } = await setup({ host: { openPrs: { [`acme/registry ${BRANCH}`]: url } } });
    await git(bare, 'branch', BRANCH, 'main');
    const r = await register();
    expect(r.json().data).toMatchObject({ status: 'pending', pr: { number: null, url } });
    expect(host.prs).toHaveLength(0);
  });

  it('is E_UNKNOWN_BRAIN with a publish hint for an unpublished brain', async () => {
    const { root, cmds } = await setup({ mountBrain: false });
    expect((await run(['brain', 'new', 'brain-x', '--description', 'X.', '--json'], root, cmds)).code).toBe(0);
    const r = await run(['register', 'brain-x', '--json'], root, cmds);
    expect(r.json().error.code).toBe('E_UNKNOWN_BRAIN');
    expect(r.json().error.message).toContain('brain publish');
  });

  it('is E_UNKNOWN_BRAIN for an unknown id', async () => {
    const { root, cmds } = await setup();
    expect((await run(['register', 'nope', '--json'], root, cmds)).json().error.code).toBe('E_UNKNOWN_BRAIN');
  });

  it('refuses a registry that is a local path before any push', async () => {
    const base = await tempDir('bm register ');
    await isolateGit({ extra: githubAlias(base) });
    const ws = await initWorkspace(base);
    const local = await registryRemote(base, 'local-registry');
    await sharedRemote(base, 'brain-sre');
    await useRegistry(ws.root, local);
    const cmds = commandsFor(fakeHost({ permissions: { 'acme/brain-sre': 'maintain' } }), async () => {});
    await run(['mount', BRAIN, '--json'], ws.root, cmds);
    const r = await run(['register', 'brain-sre', '--json'], ws.root, cmds);
    expect(r.json().error.code).toBe('E_NOT_SUPPORTED');
    expect(await branches(local)).toEqual(['main']);
  });

  it('is E_NO_REGISTRY without a registry', async () => {
    const { register } = await setup({ registry: false });
    expect((await register()).json().error.code).toBe('E_NO_REGISTRY');
  });
});
