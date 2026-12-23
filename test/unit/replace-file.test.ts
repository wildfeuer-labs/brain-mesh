import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { upgradeBrainOnDisk } from '../../src/brain/upgrade.js';
import { fixLinks } from '../../src/doctor/fix.js';
import { replaceFile } from '../../src/replace-file.js';
import { loadWorkspace } from '../../src/workspace/load.js';
import { read, write } from '../helpers/cli.js';
import { fullWorkspace, writeFiles } from '../helpers/workspace.js';

/** Runs before every real rename; a throw makes that rename fail. */
const hook = vi.hoisted(() => ({ beforeRename: null as null | ((from: string, to: string) => Promise<void> | void) }));
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>();
  return {
    ...real,
    rename: async (from: string, to: string) => {
      await hook.beforeRename?.(from, to);
      return real.rename(from, to);
    },
  };
});
beforeEach(() => {
  hook.beforeRename = null;
});

const failure = (code: string) => Object.assign(new Error(`${code}: rename failed`), { code });
const isTemp = (name: string) => name.endsWith('.tmp');

/** A new folder holding `note.md` with `text`. */
async function noteFile(text: string): Promise<{ dir: string; note: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'brain-mesh-replace-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  const note = join(dir, 'note.md');
  await writeFile(note, text, 'utf8');
  return { dir, note };
}

describe('replaceFile', () => {
  it('goes through a temporary file in the same folder that is not a note', async () => {
    const { dir, note } = await noteFile('old\n');
    let during: string[] = [];
    let texts: string[] = [];
    hook.beforeRename = async (from, to) => {
      during = (await readdir(dir)).filter((f) => f !== 'note.md');
      texts = [await readFile(from, 'utf8'), await readFile(to, 'utf8')];
    };
    await replaceFile(note, 'new\n');
    expect(during).toEqual([expect.stringMatching(/^\..*\.tmp$/)]);
    expect(texts).toEqual(['new\n', 'old\n']);
    expect(await readFile(note, 'utf8')).toBe('new\n');
    expect(await readdir(dir)).toEqual(['note.md']);
  });

  it('a failed rename leaves the original text and no temporary file', async () => {
    const { dir, note } = await noteFile('old\n');
    hook.beforeRename = () => {
      throw failure('EIO');
    };
    await expect(replaceFile(note, 'new\n')).rejects.toThrow('EIO');
    expect(await readFile(note, 'utf8')).toBe('old\n');
    expect(await readdir(dir)).toEqual(['note.md']);
  });

  it.each(['EPERM', 'EBUSY'])('retries a rename that fails with %s for a moment', async (code) => {
    const { dir, note } = await noteFile('old\n');
    let calls = 0;
    hook.beforeRename = () => {
      if (++calls <= 2) throw failure(code);
    };
    await replaceFile(note, 'new\n');
    expect(calls).toBe(3);
    expect(await readFile(note, 'utf8')).toBe('new\n');
    expect(await readdir(dir)).toEqual(['note.md']);
  });

  it('gives up on a file that stays locked, with the original intact', async () => {
    const { dir, note } = await noteFile('old\n');
    hook.beforeRename = () => {
      throw failure('EBUSY');
    };
    await expect(replaceFile(note, 'new\n')).rejects.toThrow('EBUSY');
    expect(await readFile(note, 'utf8')).toBe('old\n');
    expect(await readdir(dir)).toEqual(['note.md']);
  });

  it('a file saved by another program between two attempts is not overwritten', async () => {
    const { dir, note } = await noteFile('old\n');
    hook.beforeRename = async () => {
      await writeFile(note, 'saved meanwhile\n', 'utf8');
      throw failure('EBUSY');
    };
    await expect(replaceFile(note, 'new\n')).rejects.toThrow('it changed since it was read');
    expect(await readFile(note, 'utf8')).toBe('saved meanwhile\n');
    expect(await readdir(dir)).toEqual(['note.md']);
  });

  it('refuses a file whose text is not the expected one', async () => {
    const { dir, note } = await noteFile('edited\n');
    await expect(replaceFile(note, 'new\n', 'old\n')).rejects.toThrow('it changed since it was read');
    expect(await readFile(note, 'utf8')).toBe('edited\n');
    expect(await readdir(dir)).toEqual(['note.md']);
  });

  it('CRLF and a BOM survive', async () => {
    const { note } = await noteFile('\uFEFFa\r\nb\r\n');
    await replaceFile(note, '\uFEFFa\r\nc\r\n', '\uFEFFa\r\nb\r\n');
    expect(await readFile(note)).toEqual(Buffer.from('\uFEFFa\r\nc\r\n', 'utf8'));
  });

  // 0o666 has bits that the usual umask takes away from a new file.
  it.skipIf(process.platform === 'win32').each([0o600, 0o666, 0o755])('keeps mode %o', async (mode) => {
    const { note } = await noteFile('old\n');
    await chmod(note, mode);
    await replaceFile(note, 'new\n');
    expect((await stat(note)).mode & 0o777).toBe(mode);
  });

  it.skipIf(process.getuid?.() === 0)('refuses a read-only file, which a rename would replace', async () => {
    const { dir, note } = await noteFile('old\n');
    await chmod(note, 0o444);
    await expect(replaceFile(note, 'new\n')).rejects.toThrow(/EACCES|EPERM/);
    expect(await readFile(note, 'utf8')).toBe('old\n');
    expect(await readdir(dir)).toEqual(['note.md']);
    await chmod(note, 0o644);
  });

  it('refuses a symbolic link and leaves the link and its target alone', async (ctx) => {
    const { dir, note } = await noteFile('old\n');
    const link = join(dir, 'link.md');
    try {
      await symlink('note.md', link);
    } catch {
      ctx.skip();
    }
    await expect(replaceFile(link, 'new\n')).rejects.toThrow('it is a symbolic link');
    expect(await readFile(note, 'utf8')).toBe('old\n');
    expect((await readdir(dir)).sort()).toEqual(['link.md', 'note.md']);
  });

  it('refuses a folder and a missing file', async () => {
    const { dir } = await noteFile('old\n');
    await mkdir(join(dir, 'folder.md'));
    await expect(replaceFile(join(dir, 'folder.md'), 'new\n')).rejects.toThrow('it is not a file');
    await expect(replaceFile(join(dir, 'gone.md'), 'new\n')).rejects.toThrow('ENOENT');
    expect((await readdir(dir)).sort()).toEqual(['folder.md', 'note.md']);
  });
});

describe('the writers of existing files in a brain', () => {
  const P = 'brains/brain-team-platform';
  const temps = async (root: string) => (await readdir(join(root, 'brains'), { recursive: true })).filter(isTemp);

  it('doctor --fix: a failed rename is a warning, keeps the note and still repairs the rest', async () => {
    const root = await fullWorkspace();
    const decision = (extra = '') => `---\ntype: decision\nsummary: A test note\n${extra}updated: 2026-11-21\n---\n# Test\n`;
    const text = decision('supersedes: [old.md]\n');
    await write(root, `${P}/brain.yaml`, (await read(root, `${P}/brain.yaml`)).replace('schema: 1', 'schema: 3'));
    await writeFiles(root, { [`${P}/notes/old.md`]: decision(), [`${P}/areas/ci/a.md`]: text, [`${P}/areas/ci/b.md`]: text });
    hook.beforeRename = (_from, to) => {
      if (to.endsWith('a.md')) throw failure('EIO');
    };
    const { fixed, warnings } = await fixLinks(await loadWorkspace(root), undefined);
    expect(warnings).toEqual([{ code: 'W_WRITE_FAILED', message: `could not write ${P}/areas/ci/a.md: EIO: rename failed` }]);
    expect(fixed.map((f) => f.path)).toEqual([`${P}/areas/ci/b.md`]);
    expect(await read(root, `${P}/areas/ci/a.md`)).toBe(text);
    expect(await temps(root)).toEqual([]);
  });

  it('brain upgrade: a failed rename keeps brain.yaml', async () => {
    const root = await fullWorkspace();
    const before = await read(root, `${P}/brain.yaml`);
    hook.beforeRename = (_from, to) => {
      if (to.endsWith('brain.yaml')) throw failure('EIO');
    };
    await expect(upgradeBrainOnDisk(root, 'brain-team-platform', 2, { write: true })).rejects.toThrow('EIO');
    expect(await read(root, `${P}/brain.yaml`)).toBe(before);
    expect(await temps(root)).toEqual([]);
  });
});
