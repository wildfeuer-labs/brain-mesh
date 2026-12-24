import { lstat, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { upgradeBrainOnDisk } from '../../../src/brain/upgrade.js';
import { tempDir } from '../../helpers/fixtures.js';
import { fullWorkspace } from '../../helpers/workspace.js';

describe('upgradeBrainOnDisk symlink protection', () => {
  it('refuses to write through a symlinked brain.yaml', async (ctx) => {
    const root = await fullWorkspace();
    const outside = await tempDir('bm outside ');
    const outsideFile = join(outside, 'brain.yaml');
    await writeFile(outsideFile, 'id: evil\nschema: 1\n', 'utf8');

    const brainDir = join(root, 'brains', 'brain-team-platform');
    const manifest = join(brainDir, 'brain.yaml');
    await rm(manifest, { force: true });
    try {
      await symlink(outsideFile, manifest);
    } catch {
      ctx.skip();
    }

    await expect(upgradeBrainOnDisk(root, 'brain-team-platform', 2, { write: true })).rejects.toThrow(/symbolic link|symlink/i);
    // The outside file must be unchanged.
    expect(await readFile(outsideFile, 'utf8')).toBe('id: evil\nschema: 1\n');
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
    } catch {
      ctx.skip();
    }

    await expect(upgradeBrainOnDisk(root, 'brain-team-platform', 2, { write: true })).rejects.toThrow(/symbolic link|symlink/i);
    // Nothing must have been written to the outside directory.
    expect(await readFile(join(outside, 'existing.yaml'), 'utf8')).toBe('name: existing\n');
    // No types/README.md should have been created outside.
    await expect(readFile(join(outside, 'README.md'), 'utf8')).rejects.toThrow();
  });
});
