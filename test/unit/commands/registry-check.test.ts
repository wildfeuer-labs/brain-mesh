import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { run } from '../../helpers/cli.js';
import { tempDir, writeTree } from '../../helpers/fixtures.js';
import { isolateGit } from '../../helpers/git-env.js';
import { registryEntry, registryFiles } from '../../helpers/remotes.js';
import { git } from '../../helpers/workspace.js';

const entryFile = (id: string, over = {}) => ({ [`brains/${id}.yaml`]: stringify(registryEntry(id, over)) });

async function repo() {
  await isolateGit();
  const dir = await tempDir('bm registry check ');
  await writeTree(dir, registryFiles([registryEntry('brain-a')]));
  await git(dir, 'init', '-q', '-b', 'main');
  await git(dir, 'add', '-A');
  await git(dir, 'commit', '-q', '-m', 'base');
  return dir;
}
async function change(dir: string, files: Record<string, string>) {
  await writeTree(dir, files);
  await git(dir, 'add', '-A');
  await git(dir, 'commit', '-q', '-m', 'change');
}

const savedOutput = process.env.GITHUB_OUTPUT;
afterEach(() => {
  if (savedOutput === undefined) delete process.env.GITHUB_OUTPUT;
  else process.env.GITHUB_OUTPUT = savedOutput;
});

describe('registry check', () => {
  it('a valid addition auto-merges', async () => {
    const dir = await repo();
    await change(dir, entryFile('brain-b'));
    const r = await run(['registry', 'check', '--base', 'HEAD~1', '--json'], dir);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toEqual({ valid: true, problems: [], change: { kind: 'addition', id: 'brain-b' }, auto_merge: true });
  });

  it('an invalid entry fails with E_REGISTRY_INVALID and lists the problems', async () => {
    const dir = await repo();
    await change(dir, entryFile('brain-b', { url: 'https://github.com/acme/other.git' }));
    const r = await run(['registry', 'check', '--base', 'HEAD~1', '--json'], dir);
    expect(r.code).toBe(1);
    const e = r.json().error;
    expect(e.code).toBe('E_REGISTRY_INVALID');
    expect(e.message).toContain('brains/brain-b.yaml: url must name the repo brain-b');
  });

  it('an edit is valid but does not auto-merge', async () => {
    const dir = await repo();
    await change(dir, entryFile('brain-a', { description: 'changed' }));
    const r = await run(['registry', 'check', '--base', 'HEAD~1', '--json'], dir);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ valid: true, change: { kind: 'other' }, auto_merge: false });
  });

  it('appends auto_merge to GITHUB_OUTPUT', async () => {
    const dir = await repo();
    await change(dir, entryFile('brain-b'));
    const out = join(await tempDir('bm gh output '), 'out');
    process.env.GITHUB_OUTPUT = out;
    await run(['registry', 'check', '--base', 'HEAD~1'], dir);
    expect(await readFile(out, 'utf8')).toBe('auto_merge=true\n');
  });

  it('writes auto_merge=false before failing on an invalid registry', async () => {
    const dir = await repo();
    await rm(join(dir, 'registry.yaml'));
    const out = join(await tempDir('bm gh output '), 'out');
    process.env.GITHUB_OUTPUT = out;
    const r = await run(['registry', 'check', '--json'], dir);
    expect(r.code).toBe(1);
    expect(await readFile(out, 'utf8')).toBe('auto_merge=false\n');
  });

  it('without --base only validates', async () => {
    const dir = await repo();
    const r = await run(['registry', 'check', '--json'], dir);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toEqual({ valid: true, problems: [], change: null, auto_merge: false });
  });
});
