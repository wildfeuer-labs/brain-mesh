import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Exec, InitInfo } from '../../../scenarios/lib/claude.js';
import { preflight, PreflightError, type PreflightOptions, type ProbeResult } from '../../../scenarios/lib/preflight.js';

const VERSION = '1.2.3';
const PKG = `brain-mesh-ai-workspace@${VERSION}`;
// absolute on every platform and outside the checkout (a bare 'D:/…' is relative on Linux)
const BASE = resolve('/', 'runs', 'scenario runs');
const RUN = `${BASE}/2026-12-07 1030`;
const HOME = 'D:/home/me';

type Reply = { code: number; stdout: string; stderr: string; timedOut: boolean };
const ok = (stdout = ''): Reply => ({ code: 0, stdout, stderr: '', timedOut: false });
const fail = (stderr = '', code = 1): Reply => ({ code, stdout: '', stderr, timedOut: false });

const authStatus = (scopes: string[], login = 'me') =>
  [
    'github.com',
    `  ✓ Logged in to github.com account ${login} (keyring)`,
    '  - Active account: true',
    '  - Git operations protocol: https',
    '  - Token: gho_************************************',
    `  - Token scopes: ${scopes.map((s) => `'${s}'`).join(', ')}`,
  ].join('\n');

/** The happy path's answers, keyed by the command line; `over` replaces some. */
function answers(over: Record<string, Reply> = {}): Record<string, Reply> {
  return {
    [`npm view ${PKG} version`]: ok(`${VERSION}\n`),
    [`npx -y ${PKG} version --json`]: ok(JSON.stringify({ ok: true, command: 'version', data: { version: VERSION } })),
    'gh --version': ok('gh version 2.100.0 (2026-09-03)\nhttps://github.com/cli/cli/releases/tag/v2.100.0\n'),
    'gh auth status': ok(authStatus(['delete_repo', 'gist', 'read:org', 'repo'])),
    'gh api orgs/wildfeuer-labs/teams/brain-sandbox-writers/memberships/me': ok('{"state":"active","role":"member"}'),
    'claude --version': ok('2.1.333 (Claude Code)\n'),
    'git var GIT_AUTHOR_IDENT': ok('Me <me@example.com> 1796640602 +0100\n'),
    ...over,
  };
}

const cleanInit = (o: Partial<InitInfo> = {}): InitInfo => ({
  model: 'claude-opus-5-5',
  tools: ['Read'],
  mcpServers: [],
  slashCommands: ['capture', 'clear'],
  plugins: [],
  agents: ['Explore', 'brain-curator'],
  ...o,
});

function setup(o: { over?: Record<string, Reply>; probe?: ProbeResult | Error; files?: string[]; opts?: Partial<PreflightOptions> } = {}) {
  const calls: string[] = [];
  const cwds: Record<string, string | undefined> = {};
  const replies = answers(o.over);
  const exec: Exec = async (cmd, args, opts) => {
    const line = [cmd, ...args].join(' ');
    calls.push(line);
    cwds[line] = opts?.cwd;
    const r = replies[line];
    if (!r) throw new Error(`unexpected call: ${line}`);
    return r;
  };
  const probeDirs: string[] = [];
  const opts: PreflightOptions = {
    version: VERSION,
    base: BASE,
    runDir: RUN,
    home: HOME,
    env: {},
    exists: async (p) => (o.files ?? []).includes(p),
    probe: async (dir) => {
      calls.push('probe');
      probeDirs.push(dir);
      if (o.probe instanceof Error) throw o.probe;
      return o.probe ?? { init: cleanInit(), skills: ['capture'], agents: ['brain-curator'] };
    },
    ...o.opts,
  };
  return { calls, cwds, probeDirs, run: () => preflight(exec, opts) };
}

describe('preflight', () => {
  it('runs every check in order and returns what the report needs', async () => {
    const { calls, cwds, probeDirs, run } = setup();
    const r = await run();
    // Inside the brain-mesh checkout npx would pick the unlinked local bin, so it runs from home.
    expect(cwds[`npx -y ${PKG} version --json`]).toBe(HOME);
    expect(calls).toEqual([
      `npm view ${PKG} version`,
      `npx -y ${PKG} version --json`,
      'gh --version',
      'gh auth status',
      'gh api orgs/wildfeuer-labs/teams/brain-sandbox-writers/memberships/me',
      'claude --version',
      'git var GIT_AUTHOR_IDENT',
      'probe',
    ]);
    expect(probeDirs).toEqual([join(RUN, 'preflight')]);
    expect(r).toEqual({ login: 'me', claude: '2.1.333 (Claude Code)', gh: 'gh version 2.100.0 (2026-09-03)', init: cleanInit() });
  });

  it('an unpublished version stops before anything else runs', async () => {
    const { calls, run } = setup({ over: { [`npm view ${PKG} version`]: fail('npm error 404 No match found for version 1.2.3') } });
    await expect(run()).rejects.toThrow(/not published/);
    expect(calls).toEqual([`npm view ${PKG} version`]);
  });

  it('an empty npm view answer is not published either', async () => {
    const { calls, run } = setup({ over: { [`npm view ${PKG} version`]: ok('') } });
    await expect(run()).rejects.toThrow(/not published/);
    expect(calls).toHaveLength(1);
  });

  it('stops when npx runs another version', async () => {
    const { run } = setup({
      over: { [`npx -y ${PKG} version --json`]: ok(JSON.stringify({ ok: true, command: 'version', data: { version: '1.0.0' } })) },
    });
    await expect(run()).rejects.toThrow(/did not run 1\.2\.3 \(it reports 1\.0\.0\)/);
  });

  it('stops when gh is not logged in', async () => {
    const { calls, run } = setup({ over: { 'gh auth status': fail('You are not logged into any GitHub hosts.') } });
    await expect(run()).rejects.toThrow(/gh auth login/);
    expect(calls.at(-1)).toBe('gh auth status');
  });

  it.each(['repo', 'delete_repo', 'read:org'])('a token without %s says how to add it', async (scope) => {
    const scopes = ['repo', 'delete_repo', 'read:org', 'gist'].filter((s) => s !== scope);
    const { calls, run } = setup({ over: { 'gh auth status': ok(authStatus(scopes)) } });
    await expect(run()).rejects.toThrow(new RegExp(`gh auth refresh -s ${scope}`));
    expect(calls.at(-1)).toBe('gh auth status');
  });

  it('reads the active account when gh knows several', async () => {
    const text = [
      'github.com',
      '  ✓ Logged in to github.com account other (keyring)',
      '  - Active account: false',
      "  - Token scopes: 'gist'",
      '',
      '  ✓ Logged in to github.com account me (keyring)',
      '  - Active account: true',
      "  - Token scopes: 'repo', 'delete_repo', 'read:org'",
    ].join('\n');
    const { run } = setup({ over: { 'gh auth status': ok(text) } });
    expect((await run()).login).toBe('me');
  });

  it('stops when the login is not in the sandbox writers team', async () => {
    const { calls, run } = setup({
      over: { 'gh api orgs/wildfeuer-labs/teams/brain-sandbox-writers/memberships/me': fail('gh: Not Found (HTTP 404)') },
    });
    await expect(run()).rejects.toThrow(/me is not an active member of wildfeuer-labs\/brain-sandbox-writers \(gh: Not Found/);
    expect(calls).not.toContain('claude --version');
  });

  it('a pending team invitation is not membership', async () => {
    const { run } = setup({
      over: { 'gh api orgs/wildfeuer-labs/teams/brain-sandbox-writers/memberships/me': ok('{"state":"pending"}') },
    });
    await expect(run()).rejects.toThrow(/not an active member .*\(pending\)/);
  });

  it('stops when claude does not run', async () => {
    const { calls, run } = setup({ over: { 'claude --version': fail('not found') } });
    await expect(run()).rejects.toThrow(/Install Claude Code/);
    expect(calls).not.toContain('probe');
  });

  it('a user-level CLAUDE.md stops the run', async () => {
    const file = join(HOME, '.claude', 'CLAUDE.md');
    const { calls, run } = setup({ files: [file] });
    await expect(run()).rejects.toThrow(/CLAUDE\.md exists: a user-level CLAUDE\.md can't be shielded .*move it aside for the run/);
    expect(calls.at(-1)).toBe('claude --version');
  });

  it('a CLAUDE.md in CLAUDE_CONFIG_DIR stops the run too', async () => {
    const file = join('D:/claude-config', 'CLAUDE.md');
    const { run } = setup({ files: [file], opts: { env: { CLAUDE_CONFIG_DIR: 'D:/claude-config' } } });
    await expect(run()).rejects.toThrow(PreflightError);
    await expect(run()).rejects.toThrow(/claude-config.*move it aside/);
  });

  it('refuses a base under Claude Code temp folder', async () => {
    const { calls, run } = setup({ opts: { base: 'C:/Users/me/AppData/Local/Temp/claude/x y' } });
    await expect(run()).rejects.toThrow(PreflightError);
    expect(calls).not.toContain('git var GIT_AUTHOR_IDENT');
  });

  it('stops without a git identity', async () => {
    const { calls, run } = setup({ over: { 'git var GIT_AUTHOR_IDENT': fail('Author identity unknown', 128) } });
    await expect(run()).rejects.toThrow(/git config --global user\.name/);
    expect(calls).not.toContain('probe');
  });

  it('shielding leak stops the run', async () => {
    const { run } = setup({ probe: { init: cleanInit({ plugins: ['superpowers'] }), skills: ['capture'], agents: ['brain-curator'] } });
    await expect(run()).rejects.toThrow(/loaded user-level: plugin: superpowers/);
  });

  it('workspace skills and agents are not leaks, others are', async () => {
    const init = cleanInit({ slashCommands: ['capture', 'my-own'], agents: ['brain-curator', 'my-agent'] });
    const { run } = setup({ probe: { init, skills: ['capture'], agents: ['brain-curator'] } });
    await expect(run()).rejects.toThrow(/loaded user-level: command: my-own, agent: my-agent/);
  });

  it('a probe without an init event stops the run', async () => {
    const { run } = setup({ probe: { init: null, skills: [], agents: [] } });
    await expect(run()).rejects.toThrow(/no init event/);
  });

  it('a probe whose claude -p reports an error stops the run', async () => {
    const error = 'Failed to authenticate: this login reached its time limit and cannot be renewed.';
    const { run } = setup({ probe: { init: cleanInit(), skills: ['capture'], agents: ['brain-curator'], error } });
    await expect(run()).rejects.toThrow(PreflightError);
    await expect(run()).rejects.toThrow(/claude -p failed: Failed to authenticate.*claude auth login/s);
  });

  it('a probe that throws is a preflight error', async () => {
    const { run } = setup({ probe: new Error('init --remote failed') });
    await expect(run()).rejects.toThrow(PreflightError);
    await expect(run()).rejects.toThrow(/shielding probe failed: init --remote failed/);
  });
});
