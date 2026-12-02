import { describe, expect, it, vi } from 'vitest';
import { upgradeCommandFor } from '../../../src/commands/upgrade.js';
import { run } from '../../helpers/cli.js';
import { isolateGit } from '../../helpers/git-env.js';
import { initWorkspace } from '../../helpers/remotes.js';
import { git } from '../../helpers/workspace.js';

// The personal brain's dry run fails with a plain error (not a CliError), as a file system error would.
vi.mock('../../../src/brain/upgrade.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/brain/upgrade.js')>()),
  upgradeBrainOnDisk: async () => {
    throw new Error("EISDIR: illegal operation on a directory, open 'brains/personal/notes/x.md'\n    at fake stack");
  },
}));

describe('upgrade when the personal brain cannot be read', () => {
  it('skips it with a warning and still commits and pushes the workspace upgrade', async () => {
    await isolateGit();
    const { root, remote } = await initWorkspace();
    const r = await run(['upgrade', '--json'], root, [upgradeCommandFor({ version: '9.9.9' })]);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data.brainUpgrade).toBeNull();
    expect(r.json().data.pushed).toBe(true);
    expect(r.json().warnings).toContainEqual({ code: 'W_BRAIN_UPGRADE_SKIPPED', message: "the personal brain was not upgraded: EISDIR: illegal operation on a directory, open 'brains/personal/notes/x.md'; run brain-mesh doctor personal" });
    expect((await git(remote, 'log', '-1', '--format=%s', 'main')).trim()).toMatch(/^Upgrade brain-mesh from \S+ to 9\.9\.9$/);
    expect((await git(root, 'status', '--porcelain', '--', 'brains/personal')).trim()).toBe('');
  });
});
