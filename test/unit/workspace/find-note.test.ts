import { readFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findNote } from '../../../src/workspace/find-note.js';
import { loadWorkspace } from '../../../src/workspace/load.js';
import { tempDir } from '../../helpers/fixtures.js';
import { decision, fullWorkspace, writeFiles } from '../../helpers/workspace.js';

const NOTES = 'brains/personal/notes';
const A = `${NOTES}/a.md`;
const win32 = process.platform === 'win32';

async function workspace(files: Record<string, string> = {}) {
  const root = await fullWorkspace();
  await writeFiles(root, { [A]: decision(), ...files });
  return { root, ws: await loadWorkspace(root), notes: join(root, 'brains', 'personal', 'notes') };
}

const notFound = (message: string) => expect.objectContaining({ code: 'E_NOTE_NOT_FOUND', exitCode: 1, message }) as Error;

describe('findNote', () => {
  it('takes the path search prints, from the root and from inside a brain', async () => {
    const { root, ws, notes } = await workspace();
    expect(findNote(ws, root, A)).toBe(A);
    expect(findNote(ws, notes, A)).toBe(A);
    expect(findNote(ws, join(root, 'brains', 'brain-team-platform'), A)).toBe(A);
  });

  it('takes a path from the current folder, an absolute path and ./', async () => {
    const { root, ws, notes } = await workspace();
    expect(findNote(ws, notes, 'a.md')).toBe(A);
    expect(findNote(ws, notes, '../notes/a.md')).toBe(A);
    expect(findNote(ws, notes, join(root, 'brains', 'personal', 'notes', 'a.md'))).toBe(A);
    expect(findNote(ws, root, `./${A}`)).toBe(A);
  });

  it.runIf(win32)('takes backslashes, and any case above the workspace or in the current folder', async () => {
    const { root, ws, notes } = await workspace();
    expect(findNote(ws, root, '.\\brains\\personal\\notes\\a.md')).toBe(A);
    expect(findNote(ws, root, join(root.toUpperCase(), 'brains', 'personal', 'notes', 'a.md'))).toBe(A);
    expect(findNote(ws, notes.toUpperCase(), 'a.md')).toBe(A);
  });

  it('goes through a linked folder', async () => {
    const { root, ws } = await workspace();
    const link = join(await tempDir(), 'link');
    await symlink(root, link, 'junction');
    expect(findNote(ws, root, join(link, 'brains', 'personal', 'notes', 'a.md'))).toBe(A);
    expect(findNote(ws, join(link, 'brains', 'personal', 'notes'), 'a.md')).toBe(A);
  });

  it('the current folder wins when both readings exist', async () => {
    const nested = `${NOTES}/${A}`;
    const { ws, notes } = await workspace({ [nested]: decision() });
    expect(findNote(ws, notes, A)).toBe(nested);
  });

  it.each([`${NOTES}/gone.md`, NOTES, 'outside.md', 'mesh.yaml'])('no note at %s', async (arg) => {
    const { root, ws } = await workspace({ 'outside.md': decision() });
    expect(() => findNote(ws, root, arg)).toThrowError(notFound(`no note at ${arg}`));
  });

  it('a file that could not be read is no note', async () => {
    const { root } = await workspace();
    const ws = await loadWorkspace(root, {
      readText: (path) => (path.endsWith('a.md') ? Promise.reject(new Error('EACCES')) : readFile(path, 'utf8')),
    });
    expect(() => findNote(ws, root, A)).toThrowError(notFound(`no note at ${A}`));
  });

  it('suggests the path that differs only in case', async () => {
    const { root, ws, notes } = await workspace();
    const arg = 'brains/Personal/notes/A.md';
    expect(() => findNote(ws, root, arg)).toThrowError(notFound(`no note at ${arg}; did you mean ${A}?`));
    expect(() => findNote(ws, notes, 'A.md')).toThrowError(notFound(`no note at A.md; did you mean ${A}?`));
  });
});
