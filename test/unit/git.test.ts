import { describe, expect, it } from 'vitest';
import { git, gitOk, networkEnv, ownSshConfigured, pushFailure } from '../../src/git.js';
import { tempDir } from '../helpers/fixtures.js';
import { isolateGit } from '../helpers/git-env.js';

describe('git runner', () => {
  it('git returns non-zero exits instead of throwing', async () => {
    const r = await git(await tempDir(), ['log']);
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toMatch(/^fatal:/);
  });

  it('gitOk throws E_GIT with the first stderr line', async () => {
    await expect(gitOk(await tempDir(), ['log'])).rejects.toMatchObject({ code: 'E_GIT', message: expect.stringMatching(/^git log failed: fatal:[^\n]*$/) });
  });

  it('network git calls never prompt', () => {
    expect(networkEnv({})).toEqual({ GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' });
    expect(networkEnv({ GIT_SSH_COMMAND: 'ssh -i key' })).toEqual({ GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' });
  });

  it("a user's own ssh client is kept", async () => {
    const quiet = { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
    expect(networkEnv({ GIT_SSH: 'plink' })).toEqual(quiet);
    expect(networkEnv({}, true)).toEqual(quiet);
    await isolateGit();
    const dir = await tempDir();
    await git(dir, ['init', '-q']);
    expect(await ownSshConfigured(dir)).toBe(false);
    await git(dir, ['config', 'core.sshCommand', 'C:/Windows/System32/OpenSSH/ssh.exe']);
    expect(await ownSshConfigured(dir)).toBe(true);
  });

  it('a push GitHub refuses for want of the workflow scope says how to fix it', () => {
    const stderr = [
      'To https://github.com/acme/brain-sre.git',
      " ! [remote rejected] main -> main (refusing to allow an OAuth App to create or update workflow `.github/workflows/brain-mesh.yml` without `workflow` scope)",
      "error: failed to push some refs to 'https://github.com/acme/brain-sre.git'",
    ].join('\n');
    const why = pushFailure(stderr);
    expect(why).toContain('workflow scope');
    expect(why).toContain('gh auth refresh -h github.com -s workflow');
    expect(pushFailure('remote: Create OR UPDATE Workflow refused')).toContain('gh auth refresh');
    expect(pushFailure('error: rejected by test\nmore')).toBe('error: rejected by test');
  });
});
