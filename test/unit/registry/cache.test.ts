import { appendFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { ErrorCode } from '../../../src/output.js';
import { REGISTRY_CACHE, loadRegistry, registryUrl } from '../../../src/registry/cache.js';
import { isolateGit } from '../../helpers/git-env.js';
import { initWorkspace, pushToRemote, registryEntry, registryRemote } from '../../helpers/remotes.js';
import { git } from '../../helpers/workspace.js';

const ids = (r: { entries: { id: string }[] }) => r.entries.map((e) => e.id).sort();

describe('loadRegistry', () => {
  it('clones on the first load and sees later pushes', async () => {
    await isolateGit();
    const { base, root } = await initWorkspace();
    const bare = await registryRemote(base, 'reg', [registryEntry('brain-a')]);
    const first = await loadRegistry(root, bare);
    expect(ids(first)).toEqual(['brain-a']);
    expect(first.stale).toBe(false);
    expect(first.url).toBe(bare);
    await pushToRemote(bare, 'brains/brain-b.yaml', stringify(registryEntry('brain-b')));
    expect(ids(await loadRegistry(root, bare))).toEqual(['brain-a', 'brain-b']);
  });

  it('a changed registry url replaces the cache', async () => {
    await isolateGit();
    const { base, root } = await initWorkspace();
    const one = await registryRemote(base, 'one', [registryEntry('brain-a')]);
    const two = await registryRemote(base, 'two', [registryEntry('brain-b')]);
    await loadRegistry(root, one);
    const r = await loadRegistry(root, two);
    expect(ids(r)).toEqual(['brain-b']);
    const origin = await git(join(root, REGISTRY_CACHE), 'remote', 'get-url', 'origin');
    expect(origin.trim()).toBe(two);
  });

  it('serves the cache as stale when the remote is gone', async () => {
    await isolateGit();
    const { base, root } = await initWorkspace();
    const bare = await registryRemote(base, 'reg', [registryEntry('brain-a')]);
    await loadRegistry(root, bare);
    await rename(bare, join(base, 'gone.git'));
    const r = await loadRegistry(root, bare);
    expect(ids(r)).toEqual(['brain-a']);
    expect(r.stale).toBe(true);
    expect(r.warnings.map((w) => w.code)).toEqual(['W_REGISTRY_STALE']);
  });

  it('throws E_GIT with no cache and an unreachable url', async () => {
    await isolateGit();
    const { base, root } = await initWorkspace();
    await expect(loadRegistry(root, join(base, 'nope.git'))).rejects.toMatchObject({ code: ErrorCode.Git });
  });

  it('throws E_NOT_A_REGISTRY for a remote without registry.yaml', async () => {
    await isolateGit();
    const { base, root } = await initWorkspace();
    const { sharedRemote } = await import('../../helpers/remotes.js');
    const bare = await sharedRemote(base, 'plain', {});
    await expect(loadRegistry(root, bare)).rejects.toMatchObject({ code: ErrorCode.NotARegistry });
  });

  it('leaves an invalid entry out with a warning naming its file', async () => {
    await isolateGit();
    const { base, root } = await initWorkspace();
    const bare = await registryRemote(base, 'reg', [registryEntry('brain-a')]);
    await pushToRemote(bare, 'brains/brain-bad.yaml', 'id: [\n');
    const r = await loadRegistry(root, bare);
    expect(ids(r)).toEqual(['brain-a']);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]!.code).toBe('W_REGISTRY_ENTRY_INVALID');
    expect(r.warnings[0]!.message).toContain('brains/brain-bad.yaml');
  });
});

describe('registryUrl', () => {
  it('throws E_NO_REGISTRY when mesh.yaml has no registry', async () => {
    await isolateGit();
    const { root } = await initWorkspace();
    await expect(registryUrl(root)).rejects.toMatchObject({ code: ErrorCode.NoRegistry, message: expect.stringContaining('brain-mesh registry use <url>') });
    await expect(loadRegistry(root)).rejects.toMatchObject({ code: ErrorCode.NoRegistry });
  });

  it('returns the registry set in mesh.yaml', async () => {
    await isolateGit();
    const { root } = await initWorkspace();
    await appendFile(join(root, 'mesh.yaml'), 'registry: https://github.com/acme/registry\n');
    expect(await registryUrl(root)).toBe('https://github.com/acme/registry');
  });
});
