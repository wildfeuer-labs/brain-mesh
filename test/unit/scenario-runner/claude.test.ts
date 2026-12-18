import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ClaudeAuthError,
  HOST_SESSION_VARS,
  agentArgs,
  grade,
  graderArgs,
  gradePrompt,
  leaks,
  parseStream,
  runTurn,
  shieldedEnv,
  stderrFile,
  type Exec,
  type InitInfo,
} from '../../../scenarios/lib/claude.js';
import { FIXTURES_DIR } from '../../helpers/paths.js';

const fixture = (name: string) => readFileSync(join(FIXTURES_DIR, 'scenario-runner', name), 'utf8');
const fakeExec = (stdout: string): Exec => async () => ({ code: 0, stdout, stderr: '', timedOut: false });
const logFile = join(mkdtempSync(join(tmpdir(), 'claude-test-')), 'grade.log');
const gradeOpts = { cwd: '.', rubric: ['L1'], prompt: 'q', answer: 'a', extras: {} };

const AUTH = 'Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again';

const after = (args: string[], flag: string): string => args[args.indexOf(flag) + 1] ?? '<missing>';

describe('claude turns', () => {
  it('agent args, first turn', () => {
    const args = agentArgs({ prompt: 'Hello there', sessionId: 'sid-1', first: true, tools: 'Read Write' });
    expect(after(args, '-p')).toBe('Hello there');
    expect(after(args, '--output-format')).toBe('stream-json');
    expect(args).toContain('--verbose');
    expect(after(args, '--session-id')).toBe('sid-1');
    expect(after(args, '--setting-sources')).toBe('project,local');
    expect(args).toContain('--strict-mcp-config');
    expect(after(args, '--allowedTools')).toBe('Read Write');
    expect(args).not.toContain('--resume');
  });

  it('agent args, later turn', () => {
    const args = agentArgs({ prompt: 'More', sessionId: 'sid-1', first: false, tools: 'Read' });
    expect(after(args, '--resume')).toBe('sid-1');
    expect(args).not.toContain('--session-id');
  });

  it('parser skips non-JSON lines', () => {
    const text = fixture('stream-basic.jsonl');
    expect(text).toContain('\nWarning: something\n');
    const resultEvent = text
      .split('\n')
      .filter((l) => l.startsWith('{'))
      .map((l) => JSON.parse(l))
      .find((e) => e.type === 'result');
    const parsed = parseStream(text);
    expect(parsed.sessionId).toBe('00000000-0000-4000-8000-00000000b001');
    expect(parsed.answer).not.toBe('');
    expect(parsed.answer).toBe(resultEvent.result);
    expect(parsed.init?.model).toBeTruthy();
    expect(parsed.init?.slashCommands).toContain('ask');
    expect(parsed.toolCalls.length).toBeGreaterThan(0);
  });

  it('parser pairs tool results', () => {
    const parsed = parseStream(fixture('stream-agent.jsonl'));
    const agent = parsed.toolCalls.find((c) => c.name === 'Agent');
    expect(agent).toBeDefined();
    expect(agent!.result).not.toBe('');
    expect(agent!.parentId).toBeNull();
    const inside = parsed.toolCalls.filter((c) => c.id !== agent!.id);
    expect(inside.length).toBeGreaterThan(0);
    for (const c of inside) expect(c.parentId).toBe(agent!.id);
    expect(inside.some((c) => c.name === 'Read' && c.result !== '')).toBe(true);
  });

  it('parser on an empty or junk stream', () => {
    expect(parseStream('')).toEqual({ sessionId: '', answer: '', toolCalls: [], init: null, error: null });
    expect(parseStream('oops\n[1,2]\n"x"\n').init).toBeNull();
  });

  it('a result Claude marks as an error is the turn error', () => {
    const failed = '{"type":"result","is_error":true,"result":"API Error: 500 overloaded"}\n';
    expect(parseStream(failed)).toMatchObject({ answer: 'API Error: 500 overloaded', error: 'API Error: 500 overloaded' });
    expect(parseStream('{"type":"result","is_error":false,"result":"ok"}\n').error).toBeNull();
  });

  it('a turn whose login failed throws ClaudeAuthError', async () => {
    const stdout = `{"type":"result","is_error":true,"result":"${AUTH}"}\n`;
    const dir = mkdtempSync(join(tmpdir(), 'claude-auth-'));
    const turn = runTurn(fakeExec(stdout), { cwd: '.', prompt: 'hi', sessionId: 's', first: true, tools: '', logFile: join(dir, 'turn-1.jsonl') });
    await expect(turn).rejects.toThrow(ClaudeAuthError);
    await expect(turn).rejects.toThrow(/Failed to authenticate/);
  });

  it('a grader whose login failed throws ClaudeAuthError', async () => {
    const stdout = JSON.stringify({ type: 'result', is_error: true, result: AUTH });
    await expect(grade(fakeExec(stdout), { ...gradeOpts, logFile })).rejects.toThrow(ClaudeAuthError);
  });

  it('a grader error says what Claude reported', async () => {
    const stdout = JSON.stringify({ type: 'result', is_error: true, result: 'API Error: 529 overloaded' });
    expect(await grade(fakeExec(stdout), { ...gradeOpts, logFile })).toEqual({ pass: false, failed: [], reason: 'grader failed: API Error: 529 overloaded' });
  });

  it('grader args', () => {
    const args = graderArgs();
    expect(args).toContain('-p');
    expect(after(args, '--tools')).toBe('');
    expect(args).toContain('--json-schema');
    const schema = JSON.parse(after(args, '--json-schema'));
    expect(schema.required).toEqual(['lines', 'reason']);
    // Each line is judged after what was observed; there is no overall verdict for the grader to contradict.
    expect(Object.keys(schema.properties.lines.items.properties)).toEqual(['line', 'observed', 'holds']);
    expect(after(args, '--model')).toBe('claude-sonnet-5-5');
    expect(after(args, '--setting-sources')).toBe('project,local');
    expect(args).toContain('--strict-mcp-config');
    expect(after(args, '--output-format')).toBe('json');
  });

  it('grade prompt numbers the rubric and carries the extras', () => {
    const text = gradePrompt({ rubric: ['Says 3 days', 'Cites the sync'], prompt: 'How long?', answer: '7 days', extras: { 'git log': 'abc Seed' } });
    expect(text).toContain('L1: Says 3 days');
    expect(text).toContain('L2: Cites the sync');
    expect(text).toContain('How long?');
    expect(text).toContain('7 days');
    expect(text).toContain('git log');
    expect(text).toContain('abc Seed');
  });

  it('grade parses structured output', async () => {
    const stdout = '{"structured_output":{"lines":[{"line":"L1","observed":"kept careless","holds":false}],"reason":"kept the judgement"}}';
    expect(await grade(fakeExec(stdout), { ...gradeOpts, logFile })).toEqual({
      pass: false,
      failed: [{ line: 'L1', observed: 'kept careless' }],
      reason: 'kept the judgement',
    });
  });

  it('grade passes when every line holds, whatever the reason says', async () => {
    // From the 0.3.0-alpha.8 run, R4: the grader found the line held but still answered pass: false.
    const observed = "The answer ends with 'Should I mount it read-only and search it?', which does offer a read-only mount, so this line holds.";
    const stdout = JSON.stringify({ structured_output: { lines: [{ line: 'L1: The answer offers to mount that brain read-only.', observed, holds: true }], reason: 'All lines hold.' } });
    expect(await grade(fakeExec(stdout), { ...gradeOpts, logFile })).toEqual({ pass: true, failed: [], reason: 'All lines hold.' });
  });

  it('grade fails when a rubric line was not judged', async () => {
    const stdout = JSON.stringify({ structured_output: { lines: [{ line: 'L1: a', observed: 'ok', holds: true }], reason: 'fine' } });
    const r = await grade(fakeExec(stdout), { ...gradeOpts, rubric: ['a', 'b'], logFile });
    expect(r.pass).toBe(false);
    expect(r.reason).toBe('the grader judged 1 of 2 rubric lines');
  });

  it('grade reads the recorded grader output', async () => {
    const r = await grade(fakeExec(fixture('grader-output.json')), { ...gradeOpts, logFile });
    expect(r.pass).toBe(false);
    expect(r.failed.length).toBe(2);
  });

  it("runTurn and grade save claude's stderr beside their logs", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'claude stderr '));
    const exec: Exec = async () => ({ code: 1, stdout: '{"structured_output":{"lines":[{"line":"L1","observed":"ok","holds":true}],"reason":"ok"}}', stderr: 'warning: x\n', timedOut: false });
    await runTurn(exec, { cwd: dir, prompt: 'hi', sessionId: 's', first: true, tools: 'Read', logFile: join(dir, 'turn-2.jsonl') });
    await grade(exec, { ...gradeOpts, logFile: join(dir, 'grade-2.json') });
    expect(readFileSync(join(dir, 'turn-2.stderr.txt'), 'utf8')).toBe('warning: x\n');
    expect(readFileSync(join(dir, 'grade-2.stderr.txt'), 'utf8')).toBe('warning: x\n');
    expect(stderrFile('C:\\a.b\\turn-1')).toBe('C:\\a.b\\turn-1.stderr.txt');
  });

  it('grade fails closed', async () => {

    for (const out of ['not json at all', '{"result":"x"}', '{"structured_output":{"pass":true,"failed":[],"reason":"old shape"}}', '{"structured_output":{"lines":[{"line":"L1","observed":"x","holds":"yes"}],"reason":"r"}}']) {
      const r = await grade(fakeExec(out), { ...gradeOpts, logFile });
      expect(r.pass).toBe(false);
      expect(r.reason).toMatch(/grader output/);
    }
  });

  it('leaks', () => {
    const base: InitInfo = { model: 'm', tools: [], mcpServers: [], slashCommands: [], plugins: [], agents: [] };
    expect(leaks({ ...base, mcpServers: ['qmd'], plugins: ['superpowers'] }, [])).toEqual(['mcp: qmd', 'plugin: superpowers']);
    const recorded = parseStream(fixture('stream-basic.jsonl')).init!;
    const skills = ['ask', 'capture', 'contribute', 'define-type', 'ingest'];
    expect(leaks(recorded, skills).filter((l) => !l.startsWith('agent: '))).toEqual([]);
    expect(leaks({ ...recorded, slashCommands: [...recorded.slashCommands, 'brainstorming'] }, skills)).toContain('command: brainstorming');
    expect(leaks(recorded, ['ask'])).toContain('command: capture');
    expect(leaks({ ...base, plugins: ['cc-plugin-verbs@builtin'] }, [])).toEqual([]);
    const agents = ['consistency-reviewer', 'people-policy-reviewer'];
    expect(leaks(recorded, skills, agents)).toEqual([]);
    expect(leaks({ ...recorded, agents: [...recorded.agents, 'my-user-agent'] }, skills, agents)).toEqual(['agent: my-user-agent']);
  });

  it('parser keeps built-in plugins marked', () => {
    const init = parseStream(fixture('stream-basic.jsonl')).init!;
    expect(init.plugins).toContain('cc-plugin-verbs@builtin');
    expect(init.plugins.every((p) => p.endsWith('@builtin'))).toBe(true);
    expect(init.agents).toContain('consistency-reviewer');
  });

  it('shielded env drops the host Claude Code session', () => {
    const host = Object.fromEntries(HOST_SESSION_VARS.map((k) => [k, 'h']));
    const user = { CLAUDE_CODE_GIT_BASH_PATH: 'C:/git/bash.exe', CLAUDE_CONFIG_DIR: 'x', CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_USE_VERTEX: '1', PATH: 'p' };
    expect(shieldedEnv({ ...host, ...user })).toEqual(user);
    expect(HOST_SESSION_VARS).toContain('CLAUDECODE');
    expect(HOST_SESSION_VARS).toContain('CLAUDE_CODE_ENTRYPOINT');
  });
});
