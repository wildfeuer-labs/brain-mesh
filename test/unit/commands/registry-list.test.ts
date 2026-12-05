import { describe, expect, it } from 'vitest';
import { run } from '../../helpers/cli.js';
import { isolateGit } from '../../helpers/git-env.js';
import { initWorkspace, registryEntry, registryRemote, sharedRemote } from '../../helpers/remotes.js';
import { useRegistry } from '../../../src/commands/registry.js';

const list = (root: string, ...words: string[]) => run(['registry', 'list', ...words, '--json'], root);
const ids = (r: { json(): { data: { brains: { id: string }[] } } }) => r.json().data.brains.map((b) => b.id);

async function setup() {
  await isolateGit();
  const ws = await initWorkspace();
  const url = await registryRemote(ws.base, 'registry', [
    registryEntry('brain-sre', { name: 'SRE', description: 'On-call runbooks.', topics: ['on-call', 'monitoring'], out_of_scope: 'billing questions' }),
    registryEntry('brain-platform', { name: 'Platform' }),
  ]);
  await useRegistry(ws.root, url);
  const mounted = await sharedRemote(ws.base, 'brain-sre');
  expect((await run(['mount', mounted, '--json'], ws.root)).code).toBe(0);
  return { ...ws, url };
}

describe('registry list', () => {
  it('lists every brain sorted by id with the mount mode', async () => {
    const { root, url } = await setup();
    const r = await list(root);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data.registry).toBe(url);
    expect(r.json().data.stale).toBe(false);
    expect(r.json().data.brains.map((b: { id: string; mounted: string | null }) => [b.id, b.mounted])).toEqual([
      ['brain-platform', null],
      ['brain-sre', 'read'],
    ]);
  });

  it('filters by topic, case-insensitively, requiring every word', async () => {
    const { root } = await setup();
    expect(ids(await list(root, 'on-call'))).toEqual(['brain-sre']);
    expect(ids(await list(root, 'ON-CALL', 'monitoring'))).toEqual(['brain-sre']);
    expect(ids(await list(root, 'sre', 'platform'))).toEqual([]);
  });

  it('matches a word found only in out_of_scope', async () => {
    const { root } = await setup();
    expect(ids(await list(root, 'billing'))).toEqual(['brain-sre']);
  });

  it('prints one line per brain, marking the mounted one', async () => {
    const { root } = await setup();
    const r = await run(['registry', 'list'], root);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('brain-sre  SRE: On-call runbooks.  (mounted: read)');
    expect(r.out).toContain('brain-platform  Platform: The brain-platform brain.');
    expect(r.out).not.toContain('brain-platform  Platform: The brain-platform brain.  (mounted');
  });

  it('says so when nothing matches, or when the registry is empty', async () => {
    const { root, base } = await setup();
    expect((await run(['registry', 'list', 'nothing-like-this'], root)).out).toContain('No registered brain matches.');
    const empty = await registryRemote(base, 'empty-registry');
    await useRegistry(root, empty);
    expect((await run(['registry', 'list'], root)).out).toContain('The registry has no brains yet.');
  });

  it('is E_NO_REGISTRY when no registry is set', async () => {
    await isolateGit();
    const { root } = await initWorkspace();
    expect((await list(root)).json().error.code).toBe('E_NO_REGISTRY');
  });
});
