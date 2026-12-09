import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { undoFailedUpgrade } from '../../../src/brain/upgrade.js';
import { tempDir } from '../../helpers/fixtures.js';
import { isolateGit } from '../../helpers/git-env.js';
import { git } from '../../helpers/workspace.js';

/** A clone with one committed `brain.yaml` on schema 1; returns its dir and HEAD. */
async function clone() {
  await isolateGit();
  const dir = await tempDir('bm undo ');
  await git(dir, 'init', '-q', '-b', 'main');
  await writeFile(join(dir, 'brain.yaml'), 'id: brain-x\nschema: 1\n', 'utf8');
  await git(dir, 'add', '-A');
  await git(dir, 'commit', '-q', '-m', 'init');
  return { dir, head: (await git(dir, 'rev-parse', 'HEAD')).trim() };
}
const status = (dir: string) => git(dir, 'status', '--porcelain', '--untracked-files=all');

describe('undoFailedUpgrade', () => {
  it('puts the written files back and says so', async () => {
    const { dir, head } = await clone();
    await writeFile(join(dir, 'brain.yaml'), 'id: brain-x\nschema: 2\n', 'utf8');
    await writeFile(join(dir, 'new.md'), '# new\n', 'utf8');
    expect(await undoFailedUpgrade(dir, 'brain-x', head)).toBe('; the upgrade was undone; fix the problem and run brain upgrade again');
    expect((await status(dir)).trim()).toBe('');
    expect(await readFile(join(dir, 'brain.yaml'), 'utf8')).toContain('schema: 1');
  });

  it('says nothing when the upgrade changed nothing yet', async () => {
    const { dir, head } = await clone();
    expect(await undoFailedUpgrade(dir, 'brain-x', head)).toBe('');
  });

  it('names the commit when the upgrade was already committed', async () => {
    const { dir, head } = await clone();
    await writeFile(join(dir, 'brain.yaml'), 'id: brain-x\nschema: 2\n', 'utf8');
    await git(dir, 'commit', '-q', '-am', 'Upgrade brain schema from 1 to 2');
    const sha = (await git(dir, 'rev-parse', '--short=7', 'HEAD')).trim();
    expect(await undoFailedUpgrade(dir, 'brain-x', head)).toBe(`; the upgrade is already committed as ${sha} in brains/brain-x/, so it was kept`);
    expect(await readFile(join(dir, 'brain.yaml'), 'utf8')).toContain('schema: 2');
  });

  it('says when the files could not be put back', async () => {
    const { dir, head } = await clone();
    await writeFile(join(dir, 'brain.yaml'), 'id: brain-x\nschema: 2\n', 'utf8');
    await writeFile(join(dir, '.git', 'index.lock'), '', 'utf8'); // git reset can't take the index
    const note = await undoFailedUpgrade(dir, 'brain-x', head);
    expect(note).toMatch(/^; the upgrade could not be undone \(.+\): run git status in brains\/brain-x\/ and put back brain\.yaml$/s);
  });

  it('says when the clone could not be checked', async () => {
    const dir = await tempDir('bm undo not a repo ');
    const note = await undoFailedUpgrade(dir, 'brain-x', 'deadbeef');
    expect(note).toMatch(/^; brains\/brain-x\/ could not be checked for the upgrade's changes \(.+\): run git status there$/s);
  });
});
