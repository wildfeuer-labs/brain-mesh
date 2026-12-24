import { cp, lstat, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { upgradeBrainOnDisk } from '../../../src/brain/upgrade.js';
import { ErrorCode } from '../../../src/output.js';
import { tempDir } from '../../helpers/fixtures.js';
import { fullWorkspace } from '../../helpers/workspace.js';

describe('upgradeBrainOnDisk symlink protection', () => {
  it('refuses to write through a symlinked brain.yaml', async (ctx) => {
    const root = await fullWorkspace();
    const brainDir = join(root, 'brains', 'brain-team-platform');
    const manifest = join(brainDir, 'brain.yaml');
    // The link target holds a valid manifest with the correct id, so loadWorkspace reads it
    // through the link and the symlink is caught only by the write-loop guard.
    const manifestText = await readFile(manifest, 'utf8');
    const outside = await tempDir('bm outside ');
    const outsideFile = join(outside, 'brain.yaml');
    await writeFile(outsideFile, manifestText, 'utf8');

    await rm(manifest, { force: true });
    try {
      await symlink(outsideFile, manifest);
    } catch (err) {
      // Windows without admin or developer mode refuses file symlinks; skip only that case and fail loudly otherwise.
      const code = err instanceof Error && 'code' in err ? String(err.code) : '';
      if (process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES')) ctx.skip();
      throw err;
    }

    // E_NOT_SUPPORTED comes from the write-loop guard; replaceFile's own symlink check throws a plain Error without a code.
    await expect(upgradeBrainOnDisk(root, 'brain-team-platform', 2, { write: true })).rejects.toMatchObject({
      code: ErrorCode.NotSupported,
      message: expect.stringMatching(/symbolic link/i),
    });
    // The outside file must be unchanged.
    expect(await readFile(outsideFile, 'utf8')).toBe(manifestText);
    // The symlink itself must still be there (not replaced).
    expect((await lstat(manifest)).isSymbolicLink()).toBe(true);
  });

  it('refuses to write through a symlinked types/ directory', async (ctx) => {
    const root = await fullWorkspace();
    const outside = await tempDir('bm outside ');
    await writeFile(join(outside, 'existing.yaml'), 'name: existing\n', 'utf8');

    const brainDir = join(root, 'brains', 'brain-team-platform');
    const typesDir = join(brainDir, 'types');
    try {
      await symlink(outside, typesDir, 'junction');
    } catch (err) {
      // Windows without admin or developer mode refuses symlinks; skip only that case and fail loudly otherwise.
      const code = err instanceof Error && 'code' in err ? String(err.code) : '';
      if (process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES')) ctx.skip();
      throw err;
    }

    await expect(upgradeBrainOnDisk(root, 'brain-team-platform', 2, { write: true })).rejects.toMatchObject({
      code: ErrorCode.NotSupported,
      message: expect.stringMatching(/symbolic link/i),
    });
    // Nothing must have been written to the outside directory.
    expect(await readFile(join(outside, 'existing.yaml'), 'utf8')).toBe('name: existing\n');
    // No types/README.md should have been created outside.
    await expect(readFile(join(outside, 'README.md'), 'utf8')).rejects.toThrow();
  });

  it('a symlinked brain folder is not loaded as a brain', async (ctx) => {
    const root = await fullWorkspace();
    const outside = await tempDir('bm outside ');
    // Copy the brain content to the outside dir, then replace the brain folder with a junction.
    const brainDir = join(root, 'brains', 'brain-team-platform');
    const outsideBrain = join(outside, 'brain-team-platform');
    await cp(brainDir, outsideBrain, { recursive: true });
    await rm(brainDir, { recursive: true, force: true });
    try {
      await symlink(outsideBrain, brainDir, 'junction');
    } catch (err) {
      const code = err instanceof Error && 'code' in err ? String(err.code) : '';
      if (process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES')) ctx.skip();
      throw err;
    }

    // The workspace loader skips symlinked folders, so the brain is not found at all.
    await expect(upgradeBrainOnDisk(root, 'brain-team-platform', 2, { write: true })).rejects.toMatchObject({
      code: ErrorCode.UnknownBrain,
    });
  });
});
