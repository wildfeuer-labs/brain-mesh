import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { classifyChange, validateRegistry } from '../../../src/registry/validate.js';
import { tempDir, writeTree } from '../../helpers/fixtures.js';
import { isolateGit } from '../../helpers/git-env.js';
import { registryEntry, registryFiles } from '../../helpers/remotes.js';
import { git } from '../../helpers/workspace.js';
import { stringify } from 'yaml';

const problemsOf = async (files: Record<string, string>) => {
  const dir = await tempDir('bm registry ');
  await writeTree(dir, files);
  return (await validateRegistry(dir)).problems;
};
const entryFile = (id: string, over = {}) => ({ [`brains/${id}.yaml`]: stringify(registryEntry(id, over)) });

describe('validateRegistry', () => {
  it('accepts a registry with two entries', async () => {
    const dir = await tempDir('bm registry ');
    await writeTree(dir, registryFiles([registryEntry('brain-a'), registryEntry('brain-b')]));
    const r = await validateRegistry(dir);
    expect(r.problems).toEqual([]);
    expect(r.entries.map((e) => e.id)).toEqual(['brain-a', 'brain-b']);
  });

  it('reports a missing registry.yaml', async () => {
    const p = await problemsOf(entryFile('brain-a'));
    expect(p).toHaveLength(1);
    expect(p[0]!.path).toBe('registry.yaml');
  });

  it('says a newer brain-mesh is needed for version 2', async () => {
    const p = await problemsOf({ 'registry.yaml': 'version: 2\n' });
    expect(p).toHaveLength(1);
    expect(p[0]!.path).toBe('registry.yaml');
    expect(p[0]!.message).toContain('a newer brain-mesh is needed');
  });

  it('requires the file name to be the id', async () => {
    const p = await problemsOf({ ...registryFiles(), 'brains/brain-a.yaml': stringify(registryEntry('brain-b')) });
    expect(p).toEqual([{ path: 'brains/brain-a.yaml', message: 'file name must be the id' }]);
  });

  it('requires the url to name the repo', async () => {
    const p = await problemsOf({ ...registryFiles(), ...entryFile('brain-a', { url: 'https://github.com/acme/other.git' }) });
    expect(p).toEqual([{ path: 'brains/brain-a.yaml', message: 'url must name the repo brain-a' }]);
  });

  it('rejects other files under brains/', async () => {
    const p = await problemsOf({ ...registryFiles(), 'brains/notes.txt': 'x', 'brains/sub/x.yaml': 'x' });
    expect(p).toEqual([
      { path: 'brains/notes.txt', message: 'only brains/<id>.yaml files belong here' },
      { path: 'brains/sub/x.yaml', message: 'only brains/<id>.yaml files belong here' },
    ]);
  });

  it('gives the schema message for an entry missing owner', async () => {
    const { owner: _owner, ...rest } = registryEntry('brain-a');
    const p = await problemsOf({ ...registryFiles(), 'brains/brain-a.yaml': stringify(rest) });
    expect(p).toHaveLength(1);
    expect(p[0]!.path).toBe('brains/brain-a.yaml');
    expect(p[0]!.message).toMatch(/^owner: /);
  });
});

describe('classifyChange', () => {
  async function repo() {
    await isolateGit();
    const dir = await tempDir('bm registry git ');
    await writeTree(dir, { ...registryFiles([registryEntry('brain-a'), registryEntry('brain-b')]), 'README.md': '# r\n' });
    await git(dir, 'init', '-q', '-b', 'main');
    await git(dir, 'add', '-A');
    await git(dir, 'commit', '-q', '-m', 'base');
    return dir;
  }
  const commit = async (dir: string, msg = 'change') => {
    await git(dir, 'add', '-A');
    await git(dir, 'commit', '-q', '-m', msg);
  };

  it('an added entry is an addition', async () => {
    const dir = await repo();
    await git(dir, 'switch', '-q', '-c', 'add');
    await writeTree(dir, entryFile('brain-c'));
    await commit(dir);
    expect(await classifyChange(dir, 'main')).toEqual({ kind: 'addition', id: 'brain-c' });
  });

  it('two additions from one base are both additions', async () => {
    const dir = await repo();
    for (const id of ['brain-c', 'brain-d']) {
      await git(dir, 'switch', '-q', '-c', id, 'main');
      await writeTree(dir, entryFile(id));
      await commit(dir);
    }
    await git(dir, 'switch', '-q', 'main');
    await git(dir, 'merge', '-q', '--ff-only', 'brain-c');
    await git(dir, 'switch', '-q', 'brain-d');
    expect(await classifyChange(dir, 'main')).toEqual({ kind: 'addition', id: 'brain-d' });
  });

  it('an addition plus an edit is not an addition', async () => {
    const dir = await repo();
    await writeTree(dir, { ...entryFile('brain-c'), ...entryFile('brain-a', { description: 'changed' }) });
    await commit(dir);
    expect(await classifyChange(dir, 'HEAD~1')).toEqual({ kind: 'other' });
  });

  it('a rename is not an addition', async () => {
    const dir = await repo();
    await git(dir, 'mv', 'brains/brain-a.yaml', 'brains/brain-c.yaml');
    await commit(dir);
    expect(await classifyChange(dir, 'HEAD~1')).toEqual({ kind: 'other' });
  });

  it('a deletion is other', async () => {
    const dir = await repo();
    await rm(join(dir, 'brains', 'brain-a.yaml'));
    await commit(dir);
    expect(await classifyChange(dir, 'HEAD~1')).toEqual({ kind: 'other' });
  });

  it('an entry plus a README change is other', async () => {
    const dir = await repo();
    await writeTree(dir, { ...entryFile('brain-c'), 'README.md': '# changed\n' });
    await commit(dir);
    expect(await classifyChange(dir, 'HEAD~1')).toEqual({ kind: 'other' });
  });
});
