import { mkdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { execa } from 'execa';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { Exec } from '../../../scenarios/lib/claude.js';
import { SetupError, copyWorkspace, npxBm,personalSetup, previousVersion, publishSandbox, seedNotes, sharedSetup, statusOf, type Bm } from '../../../scenarios/lib/workspace.js';
import { run } from '../../helpers/cli.js';
import { tempDir } from '../../helpers/fixtures.js';
import { isolateGit } from '../../helpers/git-env.js';
import { emptyRemote } from '../../helpers/remotes.js';
import { git } from '../../helpers/workspace.js';

/** The real commands on the fake host, in-process. */
const inProcess: Bm = async (args, cwd) => {
  const r = await run(args, cwd);
  return { code: r.code, env: r.json(), stdout: r.out };
};

describe('scenario setups', () => {
  it('personal setup seeds and pushes', async () => {
    await isolateGit();
    const dir = join(await tempDir('bm setup '), 'scenario run');
    const ws = await personalSetup(inProcess, dir);
    expect(ws.root).toContain(' ');
    expect(ws.root).toBe(join(dir, 'workspace'));
    expect(ws.bare).toBe(join(dir, 'remote.git'));
    await stat(join(ws.root, 'brains', 'personal', 'inbox', '2026-11-20-platform-sync-transcript.md'));
    const head = await git(ws.root, 'rev-parse', 'HEAD');
    expect(head).toBe(ws.seedHead);
    expect(await git(ws.bare, 'rev-parse', 'refs/heads/main')).toBe(head);
    expect(await git(ws.root, 'log', '-1', '--format=%s')).toBe('Seed scenario notes');
    expect(await git(ws.root, 'status', '--porcelain')).toBe('');
  });

  it('seedNotes lays seeds over the personal brain and commits them', async () => {
    await isolateGit();
    const ws = await personalSetup(inProcess, join(await tempDir('bm setup '), 'seeds'));
    await seedNotes(inProcess, ws.root, ['relations', 'relations-inbox'], 'Seed the deploy decisions');
    await stat(join(ws.root, 'brains', 'personal', 'inbox', '2026-12-09-deploy-review.md'));
    await stat(join(ws.root, 'brains', 'personal', 'areas', 'ci', 'runner-cache-strategy.md'));
    expect(await readFile(join(ws.root, 'brains', 'personal', 'areas', 'deploys', 'README.md'), 'utf8')).toMatch(/staging-deploys-from-ci\.md\).* — superseded$/m);
    expect(await git(ws.root, 'log', '-1', '--format=%s')).toBe('Seed the deploy decisions');
    expect(await git(ws.root, 'status', '--porcelain')).toBe('');
  });

  it('copyWorkspace makes an independent copy pushing to its own bare remote', async () => {
    await isolateGit();
    const base = await tempDir('bm copy ');
    const from = await personalSetup(inProcess, join(base, 'R3', 'second ws'));
    const ws = await copyWorkspace(from, join(base, 'R4', 'attempt-1', 'from R3'));
    expect(ws).toEqual({ root: join(base, 'R4', 'attempt-1', 'from R3', 'workspace'), bare: join(base, 'R4', 'attempt-1', 'from R3', 'remote.git'), seedHead: from.seedHead });
    expect(await git(ws.root, 'rev-parse', 'HEAD')).toBe(await git(from.root, 'rev-parse', 'HEAD'));
    expect(await git(ws.root, 'status', '--porcelain')).toBe('');
    await writeFile(join(ws.root, 'brains', 'personal', 'inbox', 'x.md'), '# X\n');
    await git(ws.root, 'add', '-A');
    await git(ws.root, 'commit', '-q', '-m', 'only in the copy');
    await git(ws.root, 'push', '-q', 'origin', 'main');
    expect(await git(ws.bare, 'rev-parse', 'refs/heads/main')).toBe(await git(ws.root, 'rev-parse', 'HEAD'));
    expect(await git(from.bare, 'rev-parse', 'refs/heads/main')).toBe(from.seedHead);
    expect(await git(from.root, 'status', '--porcelain')).toBe('');
  });

  it('publishSandbox then sharedSetup mount the sandbox as contribute and the handbook as read', async () => {
    await isolateGit();
    const base = await tempDir('bm setup ');
    const id = 'brain-sandbox-20261207-1030';
    const sandboxBare = await emptyRemote(base, id);
    const url = sandboxBare.replace(/\\/g, '/');
    await publishSandbox(inProcess, join(base, 'sandbox setup'), { id, url });
    expect(await git(sandboxBare, 'ls-tree', '-r', '--name-only', 'main')).toContain('areas/ci/cache-ttl-decision.md');

    const noExec: Exec = async () => {
      throw new Error('exec not expected');
    };
    const dir = join(base, 'shared run');
    const ws = await sharedSetup(inProcess, noExec, dir, { sandboxUrl: url });
    await stat(join(ws.root, 'brains', 'personal', 'inbox', '2026-11-26-ci-retro.md'));
    await stat(join(ws.root, 'brains', 'brain-handbook', 'areas', 'releases', 'release-process.md'));
    const mesh = parse(await readFile(join(ws.root, 'mesh.yaml'), 'utf8')) as { mounts: { id: string; mode: string }[] };
    const modes = Object.fromEntries(mesh.mounts.map((m) => [m.id, m.mode]));
    expect(modes).toMatchObject({ [id]: 'contribute', 'brain-handbook': 'read' });
    expect(await git(ws.root, 'rev-parse', 'HEAD')).toBe(ws.seedHead);
    expect(await git(ws.bare, 'rev-parse', 'refs/heads/main')).toBe(ws.seedHead);
  });

  it('setup error on doctor errors', async () => {
    await isolateGit();
    const dir = join(await tempDir('bm setup '), 'scenario run');
    const bm: Bm = async (args, cwd) => {
      if (args[0] === 'doctor') {
        const env = { ok: true, command: 'doctor', data: { counts: { errors: 1, warnings: 0 }, findings: [] }, warnings: [] };
        return { code: 1, env, stdout: JSON.stringify(env) };
      }
      return inProcess(args, cwd);
    };
    const p = personalSetup(bm, dir);
    await expect(p).rejects.toBeInstanceOf(SetupError);
    await expect(p).rejects.toThrow(/doctor/);
  });
});

describe('npxBm', () => {
  it('runs the pinned package and parses the envelope', async () => {
    const calls: unknown[][] = [];
    const exec: Exec = async (cmd, args, o) => {
      calls.push([cmd, args, o?.cwd]);
      return { code: 0, stdout: '{"ok":true,"command":"version","data":{"version":"0.4.0"},"warnings":[]}\n', stderr: '', timedOut: false };
    };
    const r = await npxBm(exec, '0.4.0')(['version', '--json'], 'C:/w s');
    expect(calls).toEqual([['npx', ['-y', 'brain-mesh-ai-workspace@0.4.0', 'version', '--json'], 'C:/w s']]);
    expect(r.env).toMatchObject({ ok: true, command: 'version', data: { version: '0.4.0' } });
    expect(r.code).toBe(0);
  });

  it('turns output that is no envelope into E_RUNNER_PARSE', async () => {
    const exec: Exec = async () => ({ code: 1, stdout: 'npm ERR! 404', stderr: 'not found', timedOut: false });
    const r = await npxBm(exec, '9.9.9')(['doctor', '--json'], '.');
    expect(r.code).toBe(1);
    expect(r.env.ok).toBe(false);
    expect(r.env.error?.code).toBe('E_RUNNER_PARSE');
    expect(r.env.error?.message).toContain('npm ERR! 404');
    expect(r.env.error?.message).toContain('not found');
  });
});

describe('statusOf', () => {
  it("uses the repo's own line-ending setting, so a CRLF checkout with autocrlf=true reads clean", async () => {
    const root = join(await tempDir('bm status '), 'clone');
    await mkdir(root, { recursive: true });
    await git(root, 'init', '-q', '-b', 'main');
    await git(root, 'config', 'core.autocrlf', 'true');
    await writeFile(join(root, 'a.md'), '# A\nline\n');
    await git(root, 'add', '-A');
    await git(root, 'commit', '-q', '-m', 'seed');
    // a checkout under autocrlf=true writes CRLF (the index records its size); a stale mtime then makes
    // status compare content, as right after a clone
    await rm(join(root, 'a.md'));
    await execa('git', ['checkout', '--', 'a.md'], { cwd: root });
    expect(await readFile(join(root, 'a.md'), 'utf8')).toBe('# A\r\nline\r\n');
    await utimes(join(root, 'a.md'), new Date(2030, 0, 1), new Date(2030, 0, 1));
    expect(await statusOf(root)).toBe('');
  });
});

describe('previousVersion', () => {
  const versions = ['0.1.0-alpha.6', '0.2.0-alpha.1', '0.3.0-alpha.1', '0.4.0-alpha.0'];
  const exec = (calls: string[][] = []): Exec => async (cmd, args) => {
    calls.push([cmd, ...args]);
    return { code: 0, stdout: JSON.stringify(versions), stderr: '', timedOut: false };
  };

  it('picks the newest published before', async () => {
    const calls: string[][] = [];
    expect(await previousVersion(exec(calls), '0.4.0-alpha.0')).toBe('0.3.0-alpha.1');
    expect(calls).toEqual([['npm', 'view', 'brain-mesh-ai-workspace', 'versions', '--json']]);
    expect(await previousVersion(exec(), '0.1.0-alpha.6')).toBeNull();
  });

  it('compares by semver, prereleases included, and needs a strictly earlier one', async () => {
    expect(await previousVersion(exec(), '0.3.0')).toBe('0.3.0-alpha.1');
    expect(await previousVersion(exec(), '0.3.0-alpha.1')).toBe('0.2.0-alpha.1');
  });

  it('reads a single version npm prints as a string', async () => {
    const one: Exec = async () => ({ code: 0, stdout: '"0.1.0"', stderr: '', timedOut: false });
    expect(await previousVersion(one, '0.2.0')).toBe('0.1.0');
  });

  it('throws when npm fails', async () => {
    const bad: Exec = async () => ({ code: 1, stdout: '', stderr: 'offline', timedOut: false });
    await expect(previousVersion(bad, '0.2.0')).rejects.toThrow(/offline/);
  });
});
