import { relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { read, run, write } from '../../helpers/cli.js';
import { isolateGit } from '../../helpers/git-env.js';
import { emptyRemote, initWorkspace, registryEntry, registryRemote } from '../../helpers/remotes.js';
import { setPin } from '../../../src/workspace/mesh-edit.js';
import { git } from '../../helpers/workspace.js';

const commits = async (root: string) => Number((await git(root, 'rev-list', '--count', 'HEAD')).trim());
const use = (root: string, ...args: string[]) => run(['registry', 'use', ...args, '--json'], root);

async function setup() {
  await isolateGit();
  const ws = await initWorkspace();
  const url = await registryRemote(ws.base, 'registry', [registryEntry('brain-a'), registryEntry('brain-b')]);
  return { ...ws, url };
}

describe('registry use', () => {
  it('sets the registry, commits once and pushes', async () => {
    const { root, url, remote } = await setup();
    const before = await commits(root);
    const r = await use(root, url);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ registry: url, brains: 2, pushed: true });
    expect(r.json().data.commit).toMatch(/^[0-9a-f]{7,40}$/);
    expect(await read(root, 'mesh.yaml')).toContain(`registry: ${url}`);
    expect(await commits(root)).toBe(before + 1);
    expect((await git(root, 'log', '-1', '--format=%s')).trim()).toBe(`Use registry ${url}`);
    expect((await git(root, 'rev-parse', 'HEAD')).trim()).toBe((await git(remote, 'rev-parse', 'main')).trim());
  });

  it('refuses a repo that is not a registry and leaves mesh.yaml alone', async () => {
    const { root, base } = await setup();
    const notReg = await emptyRemote(base, 'plain');
    const mesh = await read(root, 'mesh.yaml');
    const r = await use(root, notReg);
    expect(r.json().error.code).toBe('E_NOT_A_REGISTRY');
    expect(await read(root, 'mesh.yaml')).toBe(mesh);
  });

  it('refuses an edited mesh.yaml', async () => {
    const { root, url } = await setup();
    await write(root, 'mesh.yaml', `${await read(root, 'mesh.yaml')}# edit\n`);
    const r = await use(root, url);
    expect(r.json().error.code).toBe('E_WORKSPACE_DIRTY');
  });

  it('the same url again makes no commit', async () => {
    const { root, url } = await setup();
    expect((await use(root, url)).code).toBe(0);
    const before = await commits(root);
    const mesh = await read(root, 'mesh.yaml');
    const again = await use(root, url);
    expect(again.code, again.out).toBe(0);
    expect(again.json().data).toMatchObject({ registry: url, brains: 2, commit: null });
    expect(await commits(root)).toBe(before);
    expect(await read(root, 'mesh.yaml')).toBe(mesh);
  });

  it('makes a relative local path absolute', async () => {
    const { root, url } = await setup();
    const rel = relative(root, url);
    const r = await use(root, rel);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data.registry).toBe(url);
    expect(await read(root, 'mesh.yaml')).toContain(`registry: ${url}`);
  });

  it('refuses a workspace pinned to another version before changing anything', async () => {
    const { root, url } = await setup();
    await setPin(root, '0.0.1');
    await git(root, 'commit', '-qam', 'pin');
    const mesh = await read(root, 'mesh.yaml');
    const { useRegistry } = await import('../../../src/commands/registry.js');
    await expect(useRegistry(root, url)).rejects.toMatchObject({ code: 'E_PIN_MISMATCH' });
    expect(await read(root, 'mesh.yaml')).toBe(mesh);
  });
});
