import { writeFile } from 'node:fs/promises';
import { execa } from 'execa';
import { GRADER_MODEL, TURN_TIMEOUT_MS } from './tools.js';

export interface ToolCall { id: string; name: string; input: Record<string, unknown>; result: string; isError: boolean; parentId: string | null }
export interface InitInfo { model: string; tools: string[]; mcpServers: string[]; slashCommands: string[]; plugins: string[]; agents: string[] }
/** `error`: the result text when Claude marked the turn as an error (`is_error`), else null. */
export interface TurnResult { sessionId: string; answer: string; toolCalls: ToolCall[]; init: InitInfo | null; timedOut: boolean; exitCode: number; error: string | null }
export interface GradeResult { pass: boolean; failed: { line: string; observed: string }[]; reason: string }
export type Exec = (
  cmd: string,
  args: string[],
  o?: { cwd?: string; timeoutMs?: number; input?: string },
) => Promise<{ code: number; stdout: string; stderr: string; timedOut: boolean }>;

/** Flags that keep the user's own Claude Code setup (user settings, plugins, MCP connectors) out of a run. */
const SHIELD = ['--setting-sources', 'project,local', '--strict-mcp-config'];

/**
 * Slash commands Claude Code itself brings, from the `system/init` event of a shielded `claude -p` run
 * (Claude Code 2.1.333, test/fixtures/scenario-runner/stream-basic.jsonl). Anything else that is not a
 * workspace skill came from the user's setup.
 */
export const BUILTIN_COMMANDS: readonly string[] = [
  'design', 'design-sync', 'dataviz', 'update-config', 'verify', 'debug', 'code-review', 'simplify', 'batch',
  'fewer-permission-prompts', 'doctor', 'claude-approvals', 'loop', 'schedule', 'claude-api', 'run',
  'run-skill-generator', 'plugin-authoring', 'advisor', 'agents', 'auto-mode-setup', 'autocompact', 'clear', 'color',
  'compact', 'config', 'output-style', 'context', 'effort', 'fast', 'focus', 'heapdump', 'init', 'mcp', 'import',
  'model', '__remote-workflow', 'workflow-launch-exec', 'reload-plugins', 'reload-skills', 'rename', 'ultrareview',
  'security-review', 'usage-credits', 'extra-usage', 'usage', 'insights', 'recap', 'skill-doctor', 'goal',
  'design-consent', 'design-revoke', 'list-agents', 'team-onboarding',
];

/** Subagents Claude Code itself brings, from the same recorded init event (its `agents` field). */
export const BUILTIN_AGENTS: readonly string[] = ['claude', 'Explore', 'general-purpose', 'Plan', 'statusline-setup', 'web-fetch'];

/**
 * Variables a host Claude Code session (here the desktop app) sets for its child processes. Inherited by a
 * nested `claude -p`, they make it a child of that session, which loads the host's tools and skills
 * (Artifact tools, slides, whiteboard). User settings such as CLAUDE_CONFIG_DIR or CLAUDE_CODE_USE_BEDROCK stay.
 */
export const HOST_SESSION_VARS: readonly string[] = [
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_HOST_SESSION_ID',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_SSE_PORT',
  'CLAUDE_CODE_DESKTOP_APP_VERSION',
  'CLAUDE_CODE_SDK_HAS_HOST_AUTH_REFRESH',
  'CLAUDE_CODE_TERMINAL_MCP_TOOLS',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_CHILD_NOTES_DIR',
  'CLAUDE_CODE_HOST_SHORT_SCRATCHPAD',
  'CLAUDE_CODE_HOST_SHORT_TEMP_DIRS',
  'CLAUDE_AGENT_SDK_VERSION',
  'CLAUDE_PID',
];

/**
 * One judgement per rubric line, `observed` before `holds`, and no overall verdict: the runner works
 * out `pass` from the lines. With a `pass` field first, the grader once answered false while its own
 * observation and reason said every line held (R4, 0.3.0-alpha.8).
 */
const GRADE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['lines', 'reason'],
  properties: {
    lines: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['line', 'observed', 'holds'],
        properties: { line: { type: 'string' }, observed: { type: 'string' }, holds: { type: 'boolean' } },
      },
    },
    reason: { type: 'string' },
  },
};

/** The environment for a child process: the caller's, minus the host session's variables (HOST_SESSION_VARS). */
export function shieldedEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const deny = new Set(HOST_SESSION_VARS.map((k) => k.toUpperCase()));
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) {
    if (!deny.has(k.toUpperCase())) env[k] = v;
  }
  return env;
}

export const realExec: Exec = async (cmd, args, o = {}) => {
  const r = await execa(cmd, args, {
    cwd: o.cwd,
    timeout: o.timeoutMs,
    reject: false,
    windowsHide: true,
    env: shieldedEnv(process.env),
    extendEnv: false,
    ...(o.input === undefined ? { stdin: 'ignore' as const } : { input: o.input }),
  });
  return {
    code: typeof r.exitCode === 'number' ? r.exitCode : -1,
    stdout: String(r.stdout ?? ''),
    stderr: String(r.stderr ?? ''),
    timedOut: Boolean(r.timedOut),
  };
};

export function agentArgs(o: { prompt: string; sessionId: string; first: boolean; tools: string }): string[] {
  return [
    '-p', o.prompt,
    '--output-format', 'stream-json', '--verbose',
    o.first ? '--session-id' : '--resume', o.sessionId,
    ...SHIELD,
    '--allowedTools', o.tools,
  ];
}

type Json = Record<string, any>;

function events(text: string): Json[] {
  const out: Json[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const v = JSON.parse(line);
      if (v && typeof v === 'object' && !Array.isArray(v)) out.push(v);
    } catch {
      // Claude Code may print warnings into the stream; they are not events.
    }
  }
  return out;
}

const names = (v: unknown): string[] =>
  Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : x?.name)).filter((x): x is string => typeof x === 'string') : [];

function initInfo(e: Json): InitInfo {
  // Claude Code lists its own plugins with path "builtin" (source "<name>@builtin"); they are kept as "<name>@builtin".
  const plugins = Array.isArray(e.plugins)
    ? e.plugins
        .map((p: any) => {
          if (typeof p === 'string') return p;
          if (typeof p?.name !== 'string') return null;
          return p.path === 'builtin' || String(p.source ?? '').endsWith('@builtin') ? `${p.name}@builtin` : p.name;
        })
        .filter((p: unknown): p is string => typeof p === 'string')
    : [];
  return {
    model: typeof e.model === 'string' ? e.model : '',
    tools: names(e.tools),
    mcpServers: names(e.mcp_servers),
    slashCommands: names(e.slash_commands),
    plugins,
    agents: names(e.agents),
  };
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((b) => (typeof b === 'string' ? b : b?.type === 'text' ? String(b.text ?? '') : '')).join('');
  }
  return '';
}

/** Claude Code could not log in: every later turn and grade fails the same way, so the run stops. */
export class ClaudeAuthError extends Error {
  override name = 'ClaudeAuthError';
}

/** Whether a result Claude marked as an error is a failed login (an expired or missing session). */
export function isAuthFailure(text: string): boolean {
  return /Failed to authenticate|claude auth login/i.test(text);
}

export function parseStream(text: string): Omit<TurnResult, 'timedOut' | 'exitCode'> {
  let sessionId = '';
  let answer = '';
  let error: string | null = null;
  let init: InitInfo | null = null;
  const calls = new Map<string, ToolCall>();
  for (const e of events(text)) {
    if (!sessionId && typeof e.session_id === 'string') sessionId = e.session_id;
    if (e.type === 'system' && e.subtype === 'init') {
      init = initInfo(e);
      if (typeof e.session_id === 'string') sessionId = e.session_id;
    } else if (e.type === 'result') {
      if (typeof e.result === 'string') answer = e.result;
      error = e.is_error === true ? (typeof e.result === 'string' && e.result !== '' ? e.result : 'claude reported an error') : null;
    } else if ((e.type === 'assistant' || e.type === 'user') && Array.isArray(e.message?.content)) {
      for (const b of e.message.content) {
        if (e.type === 'assistant' && b?.type === 'tool_use' && typeof b.id === 'string') {
          calls.set(b.id, {
            id: b.id,
            name: String(b.name ?? ''),
            input: b.input && typeof b.input === 'object' ? b.input : {},
            result: '',
            isError: false,
            parentId: typeof e.parent_tool_use_id === 'string' ? e.parent_tool_use_id : null,
          });
        } else if (e.type === 'user' && b?.type === 'tool_result') {
          const call = calls.get(b.tool_use_id);
          if (call) {
            call.result = resultText(b.content);
            call.isError = b.is_error === true;
          }
        }
      }
    }
  }
  return { sessionId, answer, toolCalls: [...calls.values()], init, error };
}

/** Where claude's stderr goes beside a log file: `turn-1.jsonl` -> `turn-1.stderr.txt`, `grade-1.json` -> `grade-1.stderr.txt`. */
export const stderrFile = (logFile: string) => logFile.replace(/\.[^./\\]*$/, '') + '.stderr.txt';

export async function runTurn(
  exec: Exec,
  o: { cwd: string; prompt: string; sessionId: string; first: boolean; tools: string; logFile: string },
): Promise<TurnResult> {
  const r = await exec('claude', agentArgs(o), { cwd: o.cwd, timeoutMs: TURN_TIMEOUT_MS });
  await writeFile(o.logFile, r.stdout);
  await writeFile(stderrFile(o.logFile), r.stderr);
  const parsed = parseStream(r.stdout);
  if (parsed.error !== null && isAuthFailure(parsed.error)) throw new ClaudeAuthError(parsed.error);
  return { ...parsed, sessionId: parsed.sessionId || o.sessionId, timedOut: r.timedOut, exitCode: r.code };
}

/** The grader reads its prompt from stdin, so a long answer never meets the Windows command-line limit. */
export function graderArgs(): string[] {
  return [
    '-p',
    '--output-format', 'json',
    '--json-schema', JSON.stringify(GRADE_SCHEMA),
    '--tools', '',
    '--model', GRADER_MODEL,
    ...SHIELD,
  ];
}

export function gradePrompt(o: { rubric: string[]; prompt: string; answer: string; extras: Record<string, string> }): string {
  const lines = [
    'You grade one answer of an AI agent against a rubric. Judge only from the material below.',
    'Add one entry to "lines" for every rubric line, in order: "line" is the rubric line as given (with its label), "observed" says briefly what the answer or the material shows for it, and "holds" is true if the line holds.',
    'Put one sentence in "reason" that sums up the judgement.',
    '',
    'Rubric:',
    ...o.rubric.map((r, i) => `- L${i + 1}: ${r}`),
    '',
    '<prompt>',
    o.prompt,
    '</prompt>',
    '',
    '<answer>',
    o.answer,
    '</answer>',
  ];
  for (const [name, value] of Object.entries(o.extras)) lines.push('', `<extra name="${name}">`, value, '</extra>');
  return lines.join('\n') + '\n';
}

interface GraderOutput { lines: { line: string; observed: string; holds: boolean }[]; reason: string }

function isGraderOutput(v: any): v is GraderOutput {
  return (
    v && typeof v === 'object' && typeof v.reason === 'string' && Array.isArray(v.lines) &&
    v.lines.every((l: any) => l && typeof l.line === 'string' && typeof l.observed === 'string' && typeof l.holds === 'boolean')
  );
}

export async function grade(
  exec: Exec,
  o: { cwd: string; rubric: string[]; prompt: string; answer: string; extras: Record<string, string>; logFile: string },
): Promise<GradeResult> {
  const r = await exec('claude', graderArgs(), { cwd: o.cwd, timeoutMs: TURN_TIMEOUT_MS, input: gradePrompt(o) });
  await writeFile(o.logFile, r.stdout);
  await writeFile(stderrFile(o.logFile), r.stderr);
  if (r.timedOut) return { pass: false, failed: [], reason: 'no grader output: the grader timed out' };
  let out: any;
  try {
    out = JSON.parse(r.stdout);
  } catch {
    return { pass: false, failed: [], reason: `grader output is not JSON (exit ${r.code})` };
  }
  if (out?.is_error === true) {
    const text = typeof out.result === 'string' && out.result !== '' ? out.result : 'claude reported an error';
    if (isAuthFailure(text)) throw new ClaudeAuthError(text);
    return { pass: false, failed: [], reason: `grader failed: ${text}` };
  }
  const s = out?.structured_output;
  if (!isGraderOutput(s)) return { pass: false, failed: [], reason: 'grader output has no valid structured_output' };
  const failed = s.lines.filter((l) => !l.holds).map((l) => ({ line: l.line, observed: l.observed }));
  if (s.lines.length < o.rubric.length) return { pass: false, failed, reason: `the grader judged ${s.lines.length} of ${o.rubric.length} rubric lines` };
  return { pass: failed.length === 0, failed, reason: s.reason };
}

/**
 * Everything user-level the init event shows: MCP servers, plugins that are not built in, and slash commands
 * and agents that neither the workspace nor Claude Code brings.
 */
export function leaks(init: InitInfo, workspaceSkills: string[], workspaceAgents: string[] = []): string[] {
  const commands = new Set([...workspaceSkills, ...BUILTIN_COMMANDS]);
  const agents = new Set([...workspaceAgents, ...BUILTIN_AGENTS]);
  return [
    ...init.mcpServers.map((m) => `mcp: ${m}`),
    ...init.plugins.filter((p) => !p.endsWith('@builtin')).map((p) => `plugin: ${p}`),
    ...init.slashCommands.filter((c) => !commands.has(c)).map((c) => `command: ${c}`),
    ...init.agents.filter((a) => !agents.has(a)).map((a) => `agent: ${a}`),
  ];
}
