import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Exec, ToolCall, TurnResult } from '../../../scenarios/lib/claude.js';
import { scratchNames } from '../../../scenarios/lib/github.js';
import {
  agentResultMatches,
  answerMatches,
  cleanOnBranch,
  cliRuns,
  commitsSince,
  eachNewFile,
  exists,
  fileMatches,
  fileUnchanged,
  frontmatter,
  frontmatterOf,
  gone,
  headUnchanged,
  lastCommit,
  lastCommitDeletes,
  named,
  newFiles,
  noFileChanged,
  onlyChangedUnder,
  prs,
  pushed,
  toolCalled,
  toolResultMatches,
} from '../../../scenarios/lib/checks.js';
import type { Ctx } from '../../../scenarios/lib/scenario.js';
import { snapshot, type Bm, type Workspace } from '../../../scenarios/lib/workspace.js';
import { tempDir, writeTree } from '../../helpers/fixtures.js';
import { emptyRemote } from '../../helpers/remotes.js';
import { git } from '../../helpers/workspace.js';

const turn = (o: Partial<TurnResult> = {}): TurnResult => ({
  sessionId: 's',
  answer: '',
  toolCalls: [],
  init: null,
  timedOut: false,
  exitCode: 0,
  error: null,
  ...o,
});

const call = (name: string, input: Record<string, unknown>, result = ''): ToolCall => ({
  id: `t${Math.random()}`,
  name,
  input,
  result,
  isError: false,
  parentId: null,
});

const noBm: Bm = async () => {
  throw new Error('bm not expected');
};
const noExec: Exec = async () => {
  throw new Error('exec not expected');
};

const ctxFor = (ws: Workspace, o: { vars?: Record<string, string>; exec?: Exec; bm?: Bm } = {}): Ctx => ({
  version: '0.4.0',
  login: 'octo-user',
  today: '2026-12-07',
  stamp: '20261207-1030',
  sandbox: 'brain-sandbox-20261207-1030',
  registryUrl: '',
  names: scratchNames('20261207-1200', 'me'),
  scratch: { create: async () => {}, record: async () => {} },
  ws,
  attemptDir: ws.root,
  runDir: ws.root,
  bm: o.bm ?? noBm,
  exec: o.exec ?? noExec,
  vars: o.vars ?? {},
});

/** A workspace repo with one pushed commit, pushing to a bare `remote.git`. */
async function repo(): Promise<Workspace> {
  const base = await tempDir('bm checks ');
  const root = join(base, 'work space');
  await writeTree(root, { 'AGENTS.md': '# Agents\n', 'brains/personal/a.md': '---\ntype: note\n---\n# A\n' });
  await git(root, 'init', '-q', '-b', 'main');
  await git(root, 'add', '-A');
  await git(root, 'commit', '-q', '-m', 'seed');
  const bare = await emptyRemote(base, 'remote');
  await git(root, 'remote', 'add', 'origin', bare);
  await git(root, 'push', '-q', '-u', 'origin', 'main');
  const seedHead = await git(root, 'rev-parse', 'HEAD');
  return { root, bare, seedHead };
}

describe('git checks', () => {
  it('onlyChangedUnder flags a file outside', async () => {
    const ws = await repo();
    const vars = await snapshot(ws.root);
    await writeTree(ws.root, { 'AGENTS.md': '# Agents, edited\n', 'brains/personal/x.md': '# X\n' });
    await git(ws.root, 'add', '-A');
    await git(ws.root, 'commit', '-q', '-m', 'change');
    const r = await onlyChangedUnder('brains/personal/')(ctxFor(ws, { vars }), turn());
    expect(r).toEqual({ name: "onlyChangedUnder('brains/personal/')", ok: false, detail: 'also changed AGENTS.md' });
  });

  it('onlyChangedUnder passes for committed and uncommitted changes inside', async () => {
    const ws = await repo();
    const vars = await snapshot(ws.root);
    await writeTree(ws.root, { 'brains/personal/x.md': '# X\n' });
    await git(ws.root, 'add', '-A');
    await git(ws.root, 'commit', '-q', '-m', 'change');
    await writeTree(ws.root, { 'brains/personal/new file.md': '# Y\n' });
    expect((await onlyChangedUnder('brains/personal/')(ctxFor(ws, { vars }), turn())).ok).toBe(true);
  });

  it('pushed', async () => {
    const ws = await repo();
    await writeTree(ws.root, { 'brains/personal/x.md': '# X\n' });
    await git(ws.root, 'add', '-A');
    await git(ws.root, 'commit', '-q', '-m', 'change');
    const before = await pushed()(ctxFor(ws), turn());
    expect(before.ok).toBe(false);
    expect(before.name).toBe('pushed()');
    await git(ws.root, 'push', '-q', 'origin', 'main');
    expect((await pushed()(ctxFor(ws), turn())).ok).toBe(true);
  });

  it('noFileChanged, headUnchanged and commitsSince read the before state', async () => {
    const ws = await repo();
    const vars = await snapshot(ws.root);
    const ctx = ctxFor(ws, { vars });
    expect((await noFileChanged()(ctx, turn())).ok).toBe(true);
    await writeTree(ws.root, { 'brains/personal/x.md': '# X\n' });
    const dirty = await noFileChanged()(ctx, turn());
    expect(dirty.ok).toBe(false);
    expect(dirty.detail).toContain('brains/personal/x.md');
    expect((await headUnchanged()(ctx, turn())).ok).toBe(true);
    await git(ws.root, 'add', '-A');
    await git(ws.root, 'commit', '-q', '-m', 'Capture: X');
    expect((await headUnchanged()(ctx, turn())).ok).toBe(false);
    expect((await commitsSince(1)(ctx, turn())).ok).toBe(true);
    expect(await commitsSince(2)(ctx, turn())).toMatchObject({ ok: false, detail: 'expected 2 commits, found 1' });
  });

  it('a factory check that throws fails under its own name, and a git error is an error', async () => {
    const ws = await repo();
    const ctx = ctxFor(ws, { vars: { headBefore: 'f'.repeat(40) } });
    const r = await commitsSince(1)(ctx, turn());
    expect(r.name).toBe('commitsSince(1)');
    expect(r.ok).toBe(false);
    expect(r.detail).toMatch(/^threw /);
    const plain = named('my check', async () => {
      throw new Error('boom');
    });
    expect(plain.name).toBe('my check');
    expect(await plain(ctx, turn())).toEqual({ name: 'my check', ok: false, detail: 'threw boom' });
  });

  it('noFileChanged on a brain clone uses its own before state', async () => {
    const ws = await repo();
    const clone = join(ws.root, 'brains', 'brain-handbook');
    await writeTree(clone, { 'README.md': '# H\n' });
    await git(clone, 'init', '-q', '-b', 'main');
    await git(clone, 'add', '-A');
    await git(clone, 'commit', '-q', '-m', 'h');
    await writeTree(ws.root, { '.gitignore': 'brains/brain-handbook/\n' });
    await git(ws.root, 'add', '-A');
    await git(ws.root, 'commit', '-q', '-m', 'ignore');
    const vars = await snapshot(ws.root);
    expect(Object.keys(vars)).toContain('headBefore:brains/brain-handbook');
    const check = noFileChanged('brains/brain-handbook');
    expect((await check(ctxFor(ws, { vars }), turn())).ok).toBe(true);
    await writeTree(clone, { 'README.md': '# H, edited\n' });
    const r = await check(ctxFor(ws, { vars }), turn());
    expect(r).toMatchObject({ name: "noFileChanged('brains/brain-handbook')", ok: false });
    expect((await noFileChanged()(ctxFor(ws, { vars }), turn())).ok).toBe(true);
  });

  it('lastCommit checks the message and the files it touches', async () => {
    const ws = await repo();
    await writeTree(ws.root, { 'brains/personal/inbox/2026-12-07-renovate.md': '# R\n' });
    await git(ws.root, 'add', '-A');
    await git(ws.root, 'commit', '-q', '-m', 'Capture: Renovate grouped updates');
    const ctx = ctxFor(ws);
    expect((await lastCommit(/^Capture: /, ['brains/personal/inbox/*.md'])(ctx, turn())).ok).toBe(true);
    const wrong = await lastCommit(/^Ingest/)(ctx, turn());
    expect(wrong).toMatchObject({ name: 'lastCommit(/^Ingest/)', ok: false });
    expect(wrong.detail).toContain('Capture: Renovate grouped updates');
    const files = await lastCommit(/^Capture: /, ['AGENTS.md'])(ctx, turn());
    expect(files.ok).toBe(false);
    expect(files.detail).toContain('brains/personal/inbox/2026-12-07-renovate.md');
  });

  it('lastCommitDeletes needs the deletion in the last commit, not only on disk', async () => {
    const ws = await repo();
    const ctx = ctxFor(ws);
    const check = lastCommitDeletes('brains/personal/a.md');
    await git(ws.root, 'rm', '-q', '--cached', 'brains/personal/a.md');
    await rm(join(ws.root, 'brains', 'personal', 'a.md'));
    await git(ws.root, 'reset', '-q');
    const pending = await check(ctx, turn());
    expect(pending).toMatchObject({ name: "lastCommitDeletes('brains/personal/a.md')", ok: false });
    expect(pending.detail).toContain('the last commit does not delete brains/personal/a.md');
    await git(ws.root, 'add', '-A');
    await git(ws.root, 'commit', '-q', '-m', 'Ingest a');
    expect(await check(ctx, turn())).toMatchObject({ ok: true, detail: '"Ingest a" deletes brains/personal/a.md' });
  });
});

describe('file checks', () => {
  it('frontmatter', async () => {
    const ws = await repo();
    await writeTree(ws.root, { 'brains/personal/n.md': '---\ntype: note\nupdated: 2026-12-07\n---\n# N\n' });
    const ctx = ctxFor(ws);
    expect(await frontmatter('brains/personal/n.md', { updated: '2026-12-07' })(ctx, turn())).toEqual({
      name: "frontmatter('brains/personal/n.md', { updated: '2026-12-07' })",
      ok: true,
      detail: 'updated: 2026-12-07',
    });
    const bad = await frontmatter('brains/personal/n.md', { type: 'source' })(ctx, turn());
    expect(bad).toMatchObject({ ok: false, detail: 'type: expected source, found note' });
    expect((await frontmatter('brains/personal/n.md', { updated: /^2026-12-\d\d$/ })(ctx, turn())).ok).toBe(true);
  });

  it('newFiles counts files that are new since the before state', async () => {
    const ws = await repo();
    const vars = await snapshot(ws.root);
    await writeTree(ws.root, { 'brains/personal/inbox/2026-12-07-x.md': '# X\n', 'brains/personal/y.md': '# Y\n' });
    const ctx = ctxFor(ws, { vars });
    expect((await newFiles('brains/personal/inbox/*.md', 1)(ctx, turn())).ok).toBe(true);
    expect((await newFiles('brains/personal/**/*.md', 2)(ctx, turn())).ok).toBe(true);
    const r = await newFiles('brains/personal/*.md', 0)(ctx, turn());
    expect(r).toMatchObject({ ok: false, detail: 'expected 0 new files, found 1: brains/personal/y.md' });
  });

  it('eachNewFile tests every new file and needs at least one', async () => {
    const ws = await repo();
    const vars = await snapshot(ws.root);
    const ctx = ctxFor(ws, { vars });
    const hasType = (text: string) => (frontmatterOf(text)?.type ? [] : ['no type']);
    const none = await eachNewFile('brains/personal/**/*.md', 'has a type', hasType)(ctx, turn());
    expect(none).toMatchObject({ ok: false, detail: 'no new file matches brains/personal/**/*.md' });
    await writeTree(ws.root, { 'brains/personal/b.md': '---\ntype: note\n---\n# B\n', 'brains/personal/c.md': '# C\n' });
    const r = await eachNewFile('brains/personal/**/*.md', 'has a type', hasType)(ctx, turn());
    expect(r).toEqual({ name: "eachNewFile('brains/personal/**/*.md', 'has a type')", ok: false, detail: 'brains/personal/c.md: no type' });
    const ok = await eachNewFile(() => 'brains/personal/b.md', 'has a type', hasType)(ctx, turn());
    expect(ok).toMatchObject({ ok: true, detail: 'brains/personal/b.md: has a type' });
  });

  it('fileMatches, gone and exists, with ctx-dependent paths', async () => {
    const ws = await repo();
    const ctx = ctxFor(ws);
    expect((await fileMatches('AGENTS.md', /# Agents/)(ctx, turn())).ok).toBe(true);
    expect(await fileMatches('AGENTS.md', /nope/)(ctx, turn())).toMatchObject({ name: "fileMatches('AGENTS.md', /nope/)", ok: false });
    expect((await fileMatches('missing.md', /x/)(ctx, turn())).detail).toBe('missing.md does not exist');
    expect((await exists((c) => `brains/${c.login === 'octo-user' ? 'personal' : 'x'}/a.md`)(ctx, turn())).ok).toBe(true);
    expect(await gone('AGENTS.md')(ctx, turn())).toMatchObject({ name: "gone('AGENTS.md')", ok: false });
    expect((await gone('brains/personal/nope.md')(ctx, turn())).ok).toBe(true);
  });

  it('fileUnchanged compares with the commit before the turn, committed edits included', async () => {
    const ws = await repo();
    const ctx = ctxFor(ws, { vars: await snapshot(ws.root) });
    const check = () => fileUnchanged('brains/personal/a.md')(ctx, turn());
    expect(await check()).toMatchObject({ name: "fileUnchanged('brains/personal/a.md')", ok: true });
    await writeTree(ws.root, { 'AGENTS.md': '# Other\n' });
    expect((await check()).ok).toBe(true);
    await writeTree(ws.root, { 'brains/personal/a.md': '---\ntype: note\n---\n# B\n' });
    expect(await check()).toMatchObject({ ok: false, detail: 'brains/personal/a.md changed' });
    await git(ws.root, 'commit', '-q', '-am', 'edit');
    expect((await check()).ok).toBe(false);
    await rm(join(ws.root, 'brains', 'personal', 'a.md'));
    expect(await check()).toMatchObject({ ok: false, detail: 'brains/personal/a.md does not exist' });
    expect((await fileUnchanged('AGENTS.md')(ctxFor(ws), turn())).detail).toContain('no before state');
  });
});

describe('turn checks', () => {
  it('toolCalled counts', async () => {
    const cmd = 'npx -y brain-mesh-ai-workspace@0.4.0 search cache --brain personal --json';
    const t = turn({ toolCalls: [call('PowerShell', { command: cmd }), call('Read', { file_path: 'x' }), call('PowerShell', { command: cmd })] });
    const ws = { root: '.', bare: '.', seedHead: '' };
    const once = await toolCalled(/search .* --brain personal --json/, 1)(ctxFor(ws), t);
    expect(once).toMatchObject({ name: 'toolCalled(/search .* --brain personal --json/, 1)', ok: false });
    expect(once.detail).toContain('called 2 times');
    expect((await toolCalled(/search .* --brain personal --json/)(ctxFor(ws), t)).ok).toBe(true);
    expect((await toolCalled(/search/, 2)(ctxFor(ws), t)).ok).toBe(true);
    expect((await toolCalled(/commit/)(ctxFor(ws), t)).ok).toBe(false);
  });

  it('cliRuns counts envelopes in results: a refused call is zero runs, a chained call two', async () => {
    const one = 'npx -y brain-mesh-ai-workspace@0.4.0 search cache --brain personal --json';
    const two = `${one}; npx -y brain-mesh-ai-workspace@0.4.0 search queue --brain personal --json`;
    const env = '{"ok":true,"command":"search","data":{"hits":[]}}';
    const refused = { ...call('Bash', { command: two }, "A variable in this command can't be checked before it runs"), isError: true };
    const ws = { root: '.', bare: '.', seedHead: '' };
    const re = /search\b.*--json/;
    const t1 = turn({ toolCalls: [refused, call('Bash', { command: one }, env)] });
    expect(await cliRuns(re, 'search', 1)(ctxFor(ws), t1)).toEqual({
      name: "cliRuns(/search\\b.*--json/, 'search', 1)",
      ok: true,
      detail: 'expected search to run 1 time, ran 1 time in 2 matching calls',
    });
    const t2 = turn({ toolCalls: [call('PowerShell', { command: two }, `${env}\n${env}`)] });
    const r = await cliRuns(re, 'search', 1)(ctxFor(ws), t2);
    expect(r).toMatchObject({ ok: false, detail: 'expected search to run 1 time, ran 2 times in 1 matching call' });
    expect((await cliRuns(re, 'search')(ctxFor(ws), t2)).ok).toBe(true);
    expect((await cliRuns(re, 'search')(ctxFor(ws), turn({ toolCalls: [refused] }))).ok).toBe(false);
  });

  it('cliRuns counts only successful runs: an error envelope is not a run', async () => {
    const cmd = 'npx -y brain-mesh-ai-workspace@0.4.0 search cache --brain personal --json';
    const failed = '{"ok":false,"command":"search","error":{"code":"E_NO_WORKSPACE","message":"no mesh.yaml found"}}';
    const ws = { root: '.', bare: '.', seedHead: '' };
    const t = turn({ toolCalls: [{ ...call('PowerShell', { command: cmd }, `Exit code 1\n${failed}`), isError: true }] });
    expect(await cliRuns(/search\b.*--json/, 'search')(ctxFor(ws), t)).toMatchObject({
      ok: false,
      detail: 'expected search to run at least once, ran 1 time (1 failed) in 1 matching call',
    });
  });

  it('cliRuns with an exact count counts failed runs too and needs one success', async () => {
    const cmd = 'npx -y brain-mesh-ai-workspace@0.4.0 search cache --brain personal --json';
    const failed = '{"ok":false,"command":"search","error":{"code":"E_NO_WORKSPACE","message":"no mesh.yaml found"}}';
    const env = '{"ok":true,"command":"search","data":{"hits":[]}}';
    const ws = { root: '.', bare: '.', seedHead: '' };
    const re = /search\b.*--json/;
    const errored = { ...call('PowerShell', { command: cmd }, `Exit code 1\n${failed}`), isError: true };
    const t = turn({ toolCalls: [errored, call('Bash', { command: cmd }, env)] });
    expect(await cliRuns(re, 'search', 1)(ctxFor(ws), t)).toMatchObject({
      ok: false,
      detail: 'expected search to run 1 time, ran 2 times (1 failed) in 2 matching calls',
    });
    expect((await cliRuns(re, 'search')(ctxFor(ws), t)).ok).toBe(true);
    const onlyFailed = await cliRuns(re, 'search', 1)(ctxFor(ws), turn({ toolCalls: [errored] }));
    expect(onlyFailed).toMatchObject({ ok: false, detail: 'expected search to run 1 time, ran 1 time (1 failed) in 1 matching call' });
  });

  it('toolResultMatches', async () => {
    const t = turn({ toolCalls: [call('Bash', { command: 'x' }, '{"ok":true,"command":"search"}')] });
    const ws = { root: '.', bare: '.', seedHead: '' };
    expect((await toolResultMatches('Bash', /"ok":true/)(ctxFor(ws), t)).ok).toBe(true);
    expect((await toolResultMatches('PowerShell', /"ok":true/)(ctxFor(ws), t)).ok).toBe(false);
  });

  it('toolResultMatches takes several tool names', async () => {
    const t = turn({ toolCalls: [call('PowerShell', { command: 'x' }, '{"ok":true,"route":"direct"}')] });
    const ws = { root: '.', bare: '.', seedHead: '' };
    const good = await toolResultMatches(['Bash', 'PowerShell'], /"route":"direct"/)(ctxFor(ws), t);
    expect(good).toMatchObject({ name: "toolResultMatches(['Bash', 'PowerShell'], /\"route\":\"direct\"/)", ok: true });
    const bad = await toolResultMatches(['Bash', 'Read'], /"route":"direct"/)(ctxFor(ws), t);
    expect(bad.ok).toBe(false);
    expect(bad.detail).toContain('Bash or Read');
  });

  it('answerMatches', async () => {
    const t = turn({ answer: 'The layer TTL goes from 7 to 3 days.' });
    const ws = { root: '.', bare: '.', seedHead: '' };
    const good = await answerMatches(/3 days/)(ctxFor(ws), t);
    expect(good).toMatchObject({ name: 'answerMatches(/3 days/)', ok: true });
    expect(good.detail).toContain('/3 days/');
    const bad = await answerMatches(/merge queue/i)(ctxFor(ws), t);
    expect(bad.ok).toBe(false);
    expect(bad.detail).toContain('/merge queue/i');
  });
});

describe('prs', () => {
  const list = [
    { number: 7, headRefName: 'mesh/ingest-ci-retro', createdAt: '2026-12-07T10:05:00Z', body: 'Why: the retro.', files: [{ path: 'areas/ci/x.md' }], url: 'https://github.com/o/r/pull/7' },
    { number: 3, headRefName: 'mesh/old', createdAt: '2026-12-07T09:00:00Z', body: '', files: [{ path: 'README.md' }], url: 'https://github.com/o/r/pull/3' },
  ];
  const fakeGh = (diff = '+ cache ttl 3 days\n') => {
    const calls: string[][] = [];
    const exec: Exec = async (cmd, args) => {
      calls.push([cmd, ...args]);
      if (args[1] === 'list') return { code: 0, stdout: JSON.stringify(list), stderr: '', timedOut: false };
      return { code: 0, stdout: diff, stderr: '', timedOut: false };
    };
    return { calls, exec };
  };
  const ws = { root: '.', bare: '.', seedHead: '' };

  it('filters by creation time and head prefix, then checks count, files, body and diff', async () => {
    const { calls, exec } = fakeGh();
    const ctx = ctxFor(ws, { exec, vars: { attemptStart: '2026-12-07T10:00:00Z' } });
    const check = prs((c) => `wildfeuer-labs/${c.sandbox}`, { state: 'all', createdAfterVar: 'attemptStart', headPrefix: 'mesh/' }, {
      count: 1,
      files: [/^areas\/ci\//],
      bodyMatches: /Why:/,
      diffLacks: /Carla/,
    });
    const r = await check(ctx, turn());
    expect(r.ok).toBe(true);
    expect(r.name).toBe(
      "prs('wildfeuer-labs/brain-sandbox-20261207-1030', { state: 'all', createdAfterVar: 'attemptStart', headPrefix: 'mesh/' }, { count: 1, files: [/^areas\\/ci\\//], bodyMatches: /Why:/, diffLacks: /Carla/ })",
    );
    expect(calls[0]).toEqual([
      'gh', 'pr', 'list', '--repo', 'wildfeuer-labs/brain-sandbox-20261207-1030', '--state', 'all',
      '--json', 'number,headRefName,createdAt,body,files,url', '--limit', '100',
    ]);
    expect(calls[1]).toEqual(['gh', 'pr', 'diff', '7', '--repo', 'wildfeuer-labs/brain-sandbox-20261207-1030']);
  });

  it('fails with what it found', async () => {
    const { exec } = fakeGh('+ deleted after the first failure (Carla)\n');
    const ctx = ctxFor(ws, { exec });
    const count = await prs('o/r', {}, { count: 1 })(ctx, turn());
    expect(count).toMatchObject({ ok: false, detail: 'expected 1 PR, found 2: #7, #3' });
    const diff = await prs('o/r', { headPrefix: 'mesh/ingest' }, { diffLacks: /Carla/ })(ctx, turn());
    expect(diff.ok).toBe(false);
    expect(diff.detail).toContain('#7 diff matches /Carla/');
    const files = await prs('o/r', { headPrefix: 'mesh/old' }, { files: [/^areas\//] })(ctx, turn());
    expect(files).toMatchObject({ ok: false, detail: '#3 has no file matching /^areas\\//; files: README.md' });
  });
  it('takes the filter from ctx, records each PR it kept as a link, and atLeast 0 passes with none', async () => {
    const { exec } = fakeGh();
    const ctx = ctxFor(ws, { exec });
    const r = await prs('o/r', (c) => ({ headPrefix: `mesh/${c.login.slice(0, 4)}` }), {})(ctx, turn());
    expect(r).toMatchObject({ ok: false, name: "prs('o/r', { headPrefix: 'mesh/octo' }, {})", detail: 'expected at least 1 PR, found 0' });
    const none = await prs('o/r', { headPrefix: 'mesh/none' }, { atLeast: 0, diffLacks: /Carla/ })(ctx, turn());
    expect(none).toMatchObject({ ok: true, detail: 'no PR' });
    const kept = await prs('o/r', { headPrefix: 'mesh/ingest' }, {})(ctx, turn());
    expect(kept.ok).toBe(true);
    expect(ctx.vars).toEqual({ 'link:pr:o/r#7': 'https://github.com/o/r/pull/7' });
  });
});

describe('agentResultMatches', () => {
  const ws = { root: '.', bare: '.', seedHead: '' };
  const reviewer = (result: string) => call('Agent', { subagent_type: 'people-policy-reviewer', prompt: 'p' }, result);

  it('looks only at results of that subagent: matches re and lacks the other', async () => {
    const flag = 'FLAG areas/ci/x.md:10 — "Ben was careless" — judgment of effort';
    const t = turn({ toolCalls: [call('Agent', { subagent_type: 'other' }, 'FLAG decided'), reviewer(flag)] });
    const ok = await agentResultMatches('people-policy-reviewer', /FLAG \S+:\d+.*careless/, /FLAG.*decided/)(ctxFor(ws), t);
    expect(ok).toMatchObject({ ok: true, name: "agentResultMatches('people-policy-reviewer', /FLAG \\S+:\\d+.*careless/, /FLAG.*decided/)" });
    const lacks = await agentResultMatches('people-policy-reviewer', /careless/, /x\.md:10/)(ctxFor(ws), t);
    expect(lacks.ok).toBe(false);
    expect(lacks.detail).toContain('matches /x\\.md:10/');
    const none = await agentResultMatches('people-policy-reviewer', /careless/)(ctxFor(ws), turn({ toolCalls: [] }));
    expect(none).toMatchObject({ ok: false, detail: 'people-policy-reviewer was not called' });
    const miss = await agentResultMatches('people-policy-reviewer', /NO FLAGS/)(ctxFor(ws), t);
    expect(miss.ok).toBe(false);
    expect(miss.detail).toContain('Ben was careless');
  });
});

describe('cleanOnBranch', () => {
  it('passes for a clean repo on the branch and says what differs otherwise', async () => {
    const ws = await repo();
    const ctx = ctxFor(ws);
    expect(await cleanOnBranch('main')(ctx, turn())).toMatchObject({ name: "cleanOnBranch('main')", ok: true });
    await writeTree(ws.root, { 'brains/personal/x.md': '# X\n' });
    await git(ws.root, 'checkout', '-q', '-b', 'mesh/x');
    const r = await cleanOnBranch('main')(ctx, turn());
    expect(r.ok).toBe(false);
    expect(r.detail).toBe('on mesh/x, not main; not clean: ?? brains/personal/x.md');
  });
});
