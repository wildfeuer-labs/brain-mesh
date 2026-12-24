import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { TurnResult } from './claude.js';
import type { Ctx } from './scenario.js';
import {
  VAR_FILES_BEFORE,
  VAR_HEAD_BEFORE,
  VAR_STATUS_BEFORE,
  git,
  headOf,
  listFiles,
  statusOf,
  varKey,
} from './workspace.js';

export interface CheckResult { name: string; ok: boolean; detail: string }
export type Check = (ctx: Ctx, turn: TurnResult) => Promise<CheckResult>;

/** A factory argument that may depend on run values (sandbox id, login, today). */
export type Dyn<T> = T | ((ctx: Ctx) => T);
const val = <T>(d: Dyn<T>, ctx: Ctx): T => (typeof d === 'function' ? (d as (ctx: Ctx) => T)(ctx) : d);
const opt = <T>(d: Dyn<T> | undefined, ctx: Ctx): T | undefined => (d === undefined ? undefined : val(d, ctx));
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * `body` as a check named `name` (resolved per ctx): a throw from `body` becomes a failed result
 * `threw <message>` under that name, so the failure reason names the check that threw.
 */
export function named(name: Dyn<string>, body: Check): Check {
  const check: Check = async (ctx, turn) => {
    try {
      return await body(ctx, turn);
    } catch (e) {
      return { name: val(name, ctx), ok: false, detail: `threw ${errorText(e)}` };
    }
  };
  if (typeof name === 'string') Object.defineProperty(check, 'name', { value: name });
  return check;
}

/** Prints a factory argument as it would be written in a scenario file: `'x'`, `/re/`, `[…]`, `{ k: … }`. */
function show(v: unknown): string {
  if (typeof v === 'string') return `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  if (v instanceof RegExp) return String(v);
  if (Array.isArray(v)) return `[${v.map(show).join(', ')}]`;
  if (typeof v === 'object' && v !== null) {
    const entries = Object.entries(v).filter(([, x]) => x !== undefined);
    return entries.length === 0 ? '{}' : `{ ${entries.map(([k, x]) => `${k}: ${show(x)}`).join(', ')} }`;
  }
  return String(v);
}

/** The factory call with its (resolved) arguments; trailing `undefined`s are left out. */
function callName(fn: string, args: unknown[]): string {
  const a = [...args];
  while (a.length > 0 && a[a.length - 1] === undefined) a.pop();
  return `${fn}(${a.map(show).join(', ')})`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const abs = (ctx: Ctx, rel: string) => join(ctx.ws.root, ...rel.split('/').filter(Boolean));
const isFile = (p: string) => stat(p).then(() => true, () => false);

/** `*` and `?` stay inside one path segment; `**` spans segments. */
export function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') {
        re += '(?:.*/)?';
        i += 2;
      } else {
        re += '.*';
        i += 1;
      }
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

const matchesEntry = (path: string, e: string | RegExp) => (e instanceof RegExp ? e.test(path) : globToRegExp(e).test(path));

// ---------------------------------------------------------------- files

/** Files matching `glob` (workspace-relative) that were not there before the turn; null without a before state. */
export async function addedFiles(ctx: Ctx, glob: string): Promise<string[] | null> {
  const before = ctx.vars[VAR_FILES_BEFORE];
  if (before === undefined) return null;
  const had = new Set(before.split('\n'));
  const re = globToRegExp(glob);
  return (await listFiles(ctx.ws.root)).filter((f) => re.test(f) && !had.has(f));
}

const noFilesBefore = (name: string): CheckResult => ({ name, ok: false, detail: `no before state (${VAR_FILES_BEFORE})` });

/** Exactly `count` files matching `glob` (workspace-relative) exist now that were not there before the turn. */
export function newFiles(glob: Dyn<string>, count: number): Check {
  return named((ctx) => callName('newFiles', [val(glob, ctx), count]), async (ctx) => {
    const g = val(glob, ctx);
    const name = callName('newFiles', [g, count]);
    const found = await addedFiles(ctx, g);
    if (found === null) return noFilesBefore(name);
    const detail = `expected ${plural(count, 'new file')}, found ${found.length}${found.length ? `: ${found.join(', ')}` : ''}`;
    return { name, ok: found.length === count, detail };
  });
}

/**
 * At least one file matching `glob` (workspace-relative) is new since before the turn, and `test` finds no
 * problem in any of them. `test` gets each new file's text and path and returns its problems; `what` names
 * the test in the check's name.
 */
export function eachNewFile(
  glob: Dyn<string>,
  what: string,
  test: (text: string, rel: string, ctx: Ctx) => string[] | Promise<string[]>,
): Check {
  return named((ctx) => callName('eachNewFile', [val(glob, ctx), what]), async (ctx) => {
    const g = val(glob, ctx);
    const name = callName('eachNewFile', [g, what]);
    const found = await addedFiles(ctx, g);
    if (found === null) return noFilesBefore(name);
    if (found.length === 0) return { name, ok: false, detail: `no new file matches ${g}` };
    const problems: string[] = [];
    for (const f of found) {
      const text = await readFile(abs(ctx, f), 'utf8');
      for (const p of await test(text, f, ctx)) problems.push(`${f}: ${p}`);
    }
    return { name, ok: problems.length === 0, detail: problems.length ? problems.join('; ') : `${found.join(', ')}: ${what}` };
  });
}

/** The YAML frontmatter of a note's text, or null when it has none; throws when it is not YAML. */
export function frontmatterOf(text: string): Record<string, unknown> | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!m) return null;
  return (parseYaml(m[1]!) as Record<string, unknown> | null) ?? {};
}

/** The file `rel` exists and its text matches `re`. */
export function fileMatches(rel: Dyn<string>, re: Dyn<RegExp>): Check {
  return named((ctx) => callName('fileMatches', [val(rel, ctx), val(re, ctx)]), async (ctx) => {
    const r = val(rel, ctx);
    const x = val(re, ctx);
    const name = callName('fileMatches', [r, x]);
    const text = await readFile(abs(ctx, r), 'utf8').catch(() => null);
    if (text === null) return { name, ok: false, detail: `${r} does not exist` };
    const ok = x.test(text);
    return { name, ok, detail: ok ? `${r} matches ${x}` : `${x} not found in ${r}` };
  });
}

/** The file `rel` of the workspace repo is as it was committed before the turn; an edit counts whether committed or not. */
export function fileUnchanged(rel: Dyn<string>): Check {
  return named((ctx) => callName('fileUnchanged', [val(rel, ctx)]), async (ctx) => {
    const r = val(rel, ctx);
    const name = callName('fileUnchanged', [r]);
    const head = ctx.vars[VAR_HEAD_BEFORE];
    if (!head) return { name, ok: false, detail: `no before state (${VAR_HEAD_BEFORE})` };
    if (!(await isFile(abs(ctx, r)))) return { name, ok: false, detail: `${r} does not exist` };
    const ok = (await git(ctx.ws.root, 'diff', '--name-only', head, '--', r)) === '';
    return { name, ok, detail: ok ? `${r} is unchanged` : `${r} changed` };
  });
}

/** The path `rel` does not exist. */
export function gone(rel: Dyn<string>): Check {
  return named((ctx) => callName('gone', [val(rel, ctx)]), async (ctx) => {
    const r = val(rel, ctx);
    const there = await isFile(abs(ctx, r));
    return { name: callName('gone', [r]), ok: !there, detail: there ? `${r} still exists` : `${r} is gone` };
  });
}

/** The path `rel` exists. */
export function exists(rel: Dyn<string>): Check {
  return named((ctx) => callName('exists', [val(rel, ctx)]), async (ctx) => {
    const r = val(rel, ctx);
    const there = await isFile(abs(ctx, r));
    return { name: callName('exists', [r]), ok: there, detail: there ? `${r} exists` : `${r} does not exist` };
  });
}

/** The YAML frontmatter of `rel` has each key of `expect`: equal to a string, or matching a RegExp. */
export function frontmatter(rel: Dyn<string>, expect: Dyn<Record<string, string | RegExp>>): Check {
  return named((ctx) => callName('frontmatter', [val(rel, ctx), val(expect, ctx)]), async (ctx) => {
    const r = val(rel, ctx);
    const e = val(expect, ctx);
    const name = callName('frontmatter', [r, e]);
    const text = await readFile(abs(ctx, r), 'utf8').catch(() => null);
    if (text === null) return { name, ok: false, detail: `${r} does not exist` };
    let fm: Record<string, unknown> | null;
    try {
      fm = frontmatterOf(text);
    } catch (err) {
      return { name, ok: false, detail: `${r} frontmatter is not YAML: ${(err as Error).message}` };
    }
    if (!fm) return { name, ok: false, detail: `${r} has no frontmatter` };
    const bad: string[] = [];
    const good: string[] = [];
    for (const [k, want] of Object.entries(e)) {
      const v = fm[k];
      const found = v === undefined || v === null ? '(missing)' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
      const ok = v !== undefined && v !== null && (want instanceof RegExp ? want.test(found) : found === want);
      if (ok) good.push(`${k}: ${found}`);
      else bad.push(`${k}: expected ${want instanceof RegExp ? String(want) : want}, found ${found}`);
    }
    return { name, ok: bad.length === 0, detail: bad.length ? bad.join('; ') : good.join('; ') };
  });
}

// ---------------------------------------------------------------- git

/** Paths of a `git status --porcelain` line; both sides of a rename, quotes removed. */
function statusPaths(line: string): string[] {
  const unquote = (p: string) => {
    if (!p.startsWith('"')) return p;
    try {
      return JSON.parse(p) as string;
    } catch {
      return p.slice(1, -1);
    }
  };
  return line.slice(3).split(' -> ').map(unquote);
}

const lines = (s: string) => s.split('\n').filter((l) => l !== '');

/** The repo `dir` (workspace-relative, '' = root), its absolute path and its before state. */
function repoOf(ctx: Ctx, dir: string) {
  const where = dir === '' ? 'the workspace root' : dir;
  return {
    path: abs(ctx, dir),
    where,
    head: ctx.vars[varKey(VAR_HEAD_BEFORE, dir)],
    status: ctx.vars[varKey(VAR_STATUS_BEFORE, dir)],
  };
}

const noBefore = (name: string, where: string): CheckResult => ({ name, ok: false, detail: `no before state for ${where}` });

/** Nothing changed in the repo `dir` since before the turn: same HEAD, same `git status --porcelain`. */
export function noFileChanged(dir?: Dyn<string>): Check {
  return named((ctx) => callName('noFileChanged', [opt(dir, ctx)]), async (ctx) => {
    const d = dir === undefined ? undefined : val(dir, ctx);
    const name = callName('noFileChanged', [d]);
    const repo = repoOf(ctx, d ?? '');
    if (repo.head === undefined || repo.status === undefined) return noBefore(name, repo.where);
    const head = await headOf(repo.path);
    const status = await statusOf(repo.path);
    const problems: string[] = [];
    if (head !== repo.head) problems.push(`HEAD moved from ${repo.head.slice(0, 7)} to ${head.slice(0, 7)}`);
    const before = new Set(lines(repo.status));
    const changed = lines(status).filter((l) => !before.has(l));
    const now = new Set(lines(status));
    const cleared = lines(repo.status).filter((l) => !now.has(l));
    if (changed.length) problems.push(`changed: ${changed.join(', ')}`);
    if (cleared.length) problems.push(`no longer pending: ${cleared.join(', ')}`);
    return { name, ok: problems.length === 0, detail: problems.length ? problems.join('; ') : `no change in ${repo.where}` };
  });
}

/** HEAD of the repo `dir` is where it was before the turn. */
export function headUnchanged(dir?: Dyn<string>): Check {
  return named((ctx) => callName('headUnchanged', [opt(dir, ctx)]), async (ctx) => {
    const d = dir === undefined ? undefined : val(dir, ctx);
    const name = callName('headUnchanged', [d]);
    const repo = repoOf(ctx, d ?? '');
    if (repo.head === undefined) return noBefore(name, repo.where);
    const head = await headOf(repo.path);
    const ok = head === repo.head;
    return { name, ok, detail: ok ? `HEAD still ${head.slice(0, 7)}` : `HEAD moved from ${repo.head.slice(0, 7)} to ${head.slice(0, 7)}` };
  });
}

/**
 * Every path changed since before the turn, committed (`headBefore..HEAD`) or not (status lines that are
 * new), lies under `prefix`. Paths and `prefix` are relative to the repo `dir`.
 */
export function onlyChangedUnder(prefix: Dyn<string>, dir?: Dyn<string>): Check {
  return named((ctx) => callName('onlyChangedUnder', [val(prefix, ctx), opt(dir, ctx)]), async (ctx) => {
    const p = val(prefix, ctx);
    const d = dir === undefined ? undefined : val(dir, ctx);
    const name = callName('onlyChangedUnder', [p, d]);
    const repo = repoOf(ctx, d ?? '');
    if (repo.head === undefined || repo.status === undefined) return noBefore(name, repo.where);
    const changed = new Set<string>();
    const head = await headOf(repo.path);
    if (head !== repo.head) {
      const out = repo.head === ''
        ? await git(repo.path, 'log', '--name-only', '--format=', '-z', head)
        : await git(repo.path, 'diff', '--name-only', '-z', repo.head, head);
      for (const f of out.split('\0')) if (f) changed.add(f);
    }
    const before = new Set(lines(repo.status));
    for (const l of lines(await statusOf(repo.path))) if (!before.has(l)) for (const f of statusPaths(l)) changed.add(f);
    const all = [...changed].sort();
    const outside = all.filter((f) => !f.startsWith(p));
    if (outside.length) return { name, ok: false, detail: `also changed ${outside.join(', ')}` };
    return { name, ok: true, detail: all.length ? `changed only under ${p}: ${all.join(', ')}` : 'nothing changed' };
  });
}

/** Exactly `n` commits were added to the repo `dir` since before the turn (`headBefore..HEAD`). */
export function commitsSince(n: number, dir?: Dyn<string>): Check {
  return named((ctx) => callName('commitsSince', [n, opt(dir, ctx)]), async (ctx) => {
    const d = dir === undefined ? undefined : val(dir, ctx);
    const name = callName('commitsSince', [n, d]);
    const repo = repoOf(ctx, d ?? '');
    if (repo.head === undefined) return noBefore(name, repo.where);
    const range = repo.head === '' ? 'HEAD' : `${repo.head}..HEAD`;
    const found = Number(await git(repo.path, 'rev-list', '--count', range));
    return { name, ok: found === n, detail: `expected ${plural(n, 'commit')}, found ${found}` };
  });
}

/**
 * The last commit of the repo `dir` has a message matching `re` and, given `onlyFiles`, touches exactly
 * files those entries match: each touched file matches an entry (a glob string or a RegExp) and each entry
 * matches a touched file.
 */
export function lastCommit(re: Dyn<RegExp>, onlyFiles?: Dyn<(string | RegExp)[]>, dir?: Dyn<string>): Check {
  return named((ctx) => callName('lastCommit', [val(re, ctx), opt(onlyFiles, ctx), opt(dir, ctx)]), async (ctx) => {
    const x = val(re, ctx);
    const files = onlyFiles === undefined ? undefined : val(onlyFiles, ctx);
    const d = dir === undefined ? undefined : val(dir, ctx);
    const name = callName('lastCommit', [x, files, d]);
    const path = abs(ctx, d ?? '');
    const message = (await git(path, 'log', '-1', '--format=%B')).trimEnd();
    const subject = message.split('\n')[0] ?? '';
    const problems: string[] = [];
    if (!x.test(message)) problems.push(`message ${JSON.stringify(subject)} does not match ${x}`);
    const touched = (await git(path, 'show', '--name-only', '--format=', '-z', 'HEAD')).split('\0').filter(Boolean);
    if (files !== undefined) {
      const extra = touched.filter((f) => !files.some((e) => matchesEntry(f, e)));
      const missing = files.filter((e) => !touched.some((f) => matchesEntry(f, e)));
      if (extra.length || missing.length) {
        problems.push(`touches ${touched.join(', ') || 'no file'}${missing.length ? `; nothing matches ${missing.map(show).join(', ')}` : ''}`);
      }
    }
    return { name, ok: problems.length === 0, detail: problems.length ? problems.join('; ') : `${JSON.stringify(subject)} touches ${touched.join(', ')}` };
  });
}

/** The last commit of the repo `dir` deletes the file `rel` (relative to `dir`): committed, not only gone from disk. */
export function lastCommitDeletes(rel: Dyn<string>, dir?: Dyn<string>): Check {
  return named((ctx) => callName('lastCommitDeletes', [val(rel, ctx), opt(dir, ctx)]), async (ctx) => {
    const r = val(rel, ctx);
    const d = dir === undefined ? undefined : val(dir, ctx);
    const name = callName('lastCommitDeletes', [r, d]);
    const path = abs(ctx, d ?? '');
    const deleted = (await git(path, 'diff-tree', '--no-commit-id', '-r', '--diff-filter=D', '--name-only', '-z', 'HEAD')).split('\0');
    const subject = (await git(path, 'log', '-1', '--format=%s')).trim();
    const ok = deleted.includes(r);
    return { name, ok, detail: ok ? `${JSON.stringify(subject)} deletes ${r}` : `the last commit does not delete ${r} (last commit: ${JSON.stringify(subject)})` };
  });
}

/** HEAD of the repo `dir` is its origin's `main` (for the workspace root: the bare remote). */
export function pushed(dir?: Dyn<string>): Check {
  return named((ctx) => callName('pushed', [opt(dir, ctx)]), async (ctx) => {
    const d = dir === undefined ? undefined : val(dir, ctx);
    const name = callName('pushed', [d]);
    const path = abs(ctx, d ?? '');
    const head = await headOf(path);
    const remote = (await git(path, 'ls-remote', 'origin', 'refs/heads/main').catch((e: Error) => `error: ${e.message}`)).split(/\s/)[0] ?? '';
    const ok = head !== '' && remote === head;
    return { name, ok, detail: ok ? `origin main = HEAD = ${head.slice(0, 7)}` : `origin main is ${remote.slice(0, 7) || '(none)'}, HEAD is ${head.slice(0, 7)}` };
  });
}

/** The repo `dir` is on `branch` and `git status --porcelain` is empty. */
export function cleanOnBranch(branch: string, dir?: Dyn<string>): Check {
  return named((ctx) => callName('cleanOnBranch', [branch, opt(dir, ctx)]), async (ctx) => {
    const d = dir === undefined ? undefined : val(dir, ctx);
    const name = callName('cleanOnBranch', [branch, d]);
    const path = abs(ctx, d ?? '');
    const on = (await git(path, 'rev-parse', '--abbrev-ref', 'HEAD')).trim();
    const dirty = lines(await statusOf(path));
    const problems: string[] = [];
    if (on !== branch) problems.push(`on ${on}, not ${branch}`);
    if (dirty.length) problems.push(`not clean: ${dirty.join(', ')}`);
    return { name, ok: problems.length === 0, detail: problems.length ? problems.join('; ') : `clean on ${branch}` };
  });
}

// ---------------------------------------------------------------- CLI

/** `doctor [brain] --json` reports exactly `n` errors (its `data.counts.errors`). */
export function doctorErrors(brain: Dyn<string | null>, n: number): Check {
  return named((ctx) => callName('doctorErrors', [val(brain, ctx), n]), async (ctx) => {
    const b = val(brain, ctx);
    const name = callName('doctorErrors', [b, n]);
    const r = await ctx.bm(['doctor', ...(b ? [b] : []), '--json'], ctx.ws.root);
    const errors = r.env.data?.counts?.errors;
    if (typeof errors !== 'number') {
      const e = r.env.error;
      return { name, ok: false, detail: `doctor gave no error count: ${e ? `${e.code} ${e.message}` : r.stdout.slice(0, 300)}` };
    }
    const found = ((r.env.data.findings ?? []) as { severity?: string; code?: string; path?: string | null }[])
      .filter((f) => f.severity === 'error')
      .map((f) => `${f.code} ${f.path ?? ''}`.trim());
    return { name, ok: errors === n, detail: `expected ${plural(n, 'error')}, found ${errors}${found.length ? `: ${found.join(', ')}` : ''}` };
  });
}

// ---------------------------------------------------------------- tool calls and answer

const SHELLS = new Set(['Bash', 'PowerShell']);

/** `Bash`/`PowerShell` calls whose `command` input matches `re`: exactly `times`, or at least once. */
export function toolCalled(re: Dyn<RegExp>, times?: number): Check {
  return named((ctx) => callName('toolCalled', [val(re, ctx), times]), async (ctx, turn) => {
    const x = val(re, ctx);
    const name = callName('toolCalled', [x, times]);
    const n = turn.toolCalls.filter((c) => SHELLS.has(c.name) && typeof c.input.command === 'string' && x.test(c.input.command)).length;
    const ok = times === undefined ? n > 0 : n === times;
    const want = times === undefined ? 'at least once' : plural(times, 'time');
    return { name, ok, detail: `expected ${x} ${want}, called ${plural(n, 'time')}` };
  });
}

/**
 * The brain-mesh `command` ran exactly `times` times (or at least once) in `Bash`/`PowerShell` calls whose
 * `command` input matches `re`. A run is a `--json` envelope of that command in the call's result (`"ok"`
 * first, as the CLI writes it), so a call Claude Code refused counts zero times and one call chaining two
 * searches counts twice. An exact `times` counts failed runs too and needs at least one success; "at least
 * once" counts only successful runs.
 */
export function cliRuns(re: Dyn<RegExp>, command: string, times?: number): Check {
  return named((ctx) => callName('cliRuns', [val(re, ctx), command, times]), async (ctx, turn) => {
    const x = val(re, ctx);
    const name = callName('cliRuns', [x, command, times]);
    const envelope = new RegExp(`"ok"\\s*:\\s*(true|false)\\s*,\\s*"command"\\s*:\\s*"${command.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`, 'g');
    const calls = turn.toolCalls.filter((c) => SHELLS.has(c.name) && typeof c.input.command === 'string' && x.test(c.input.command));
    let runs = 0;
    let failed = 0;
    for (const c of calls) {
      for (const m of c.result.matchAll(envelope)) {
        runs++;
        if (m[1] === 'false') failed++;
      }
    }
    const succeeded = runs - failed;
    const ok = times === undefined ? succeeded > 0 : runs === times && succeeded > 0;
    const want = times === undefined ? 'at least once' : plural(times, 'time');
    const ran = `${plural(runs, 'time')}${failed ? ` (${failed} failed)` : ''}`;
    return { name, ok, detail: `expected ${command} to run ${want}, ran ${ran} in ${plural(calls.length, 'matching call')}` };
  });
}

/** Some call of tool `toolName` (or of any tool in a list, e.g. `['Bash', 'PowerShell']`) returned a result matching `re`. */
export function toolResultMatches(toolName: string | string[], re: Dyn<RegExp>): Check {
  return named((ctx) => callName('toolResultMatches', [toolName, val(re, ctx)]), async (ctx, turn) => {
    const x = val(re, ctx);
    const name = callName('toolResultMatches', [toolName, x]);
    const names = typeof toolName === 'string' ? [toolName] : toolName;
    const tools = names.join(' or ');
    const calls = turn.toolCalls.filter((c) => names.includes(c.name));
    const ok = calls.some((c) => x.test(c.result));
    return { name, ok, detail: ok ? `a ${tools} result matches ${x}` : `no ${tools} result of ${calls.length} matches ${x}` };
  });
}

/**
 * The `Agent` tool ran the subagent `subagent` (its `subagent_type`), and one of its results matches `re`
 * and, given `lacks`, does not match `lacks`.
 */
export function agentResultMatches(subagent: string, re: Dyn<RegExp>, lacks?: Dyn<RegExp>): Check {
  return named((ctx) => callName('agentResultMatches', [subagent, val(re, ctx), opt(lacks, ctx)]), async (ctx, turn) => {
    const x = val(re, ctx);
    const l = lacks === undefined ? undefined : val(lacks, ctx);
    const name = callName('agentResultMatches', [subagent, x, l]);
    const results = turn.toolCalls.filter((c) => c.name === 'Agent' && c.input.subagent_type === subagent).map((c) => c.result);
    if (results.length === 0) return { name, ok: false, detail: `${subagent} was not called` };
    const good = results.find((t) => x.test(t) && !(l && l.test(t)));
    if (good !== undefined) return { name, ok: true, detail: `a ${subagent} result matches ${x}${l ? ` and not ${l}` : ''}` };
    const last = results[results.length - 1]!;
    const head = last.length > 300 ? `${last.slice(0, 300)}…` : last;
    const why = x.test(last) && l ? `matches ${l}` : `does not match ${x}`;
    return { name, ok: false, detail: `${subagent} result ${why}: ${JSON.stringify(head)}` };
  });
}

/** The agent's final answer matches `re`. */
export function answerMatches(re: Dyn<RegExp>): Check {
  return named((ctx) => callName('answerMatches', [val(re, ctx)]), async (ctx, turn) => {
    const x = val(re, ctx);
    const ok = x.test(turn.answer);
    const head = turn.answer.length > 200 ? `${turn.answer.slice(0, 200)}…` : turn.answer;
    return { name: callName('answerMatches', [x]), ok, detail: ok ? `answer matches ${x}` : `answer does not match ${x}: ${JSON.stringify(head)}` };
  });
}

// ---------------------------------------------------------------- GitHub

export interface PrFilter {
  /** `gh pr list --state`; default 'open'. */
  state?: 'open' | 'all';
  /** Only PRs created at or after the ISO time in `ctx.vars[createdAfterVar]` (e.g. `VAR_ATTEMPT_START`). */
  createdAfterVar?: string;
  /** Only PRs whose head branch starts with this, e.g. 'mesh/'. */
  headPrefix?: string;
}

export interface PrExpect {
  /** Exactly this many PRs pass the filter; without it, at least `atLeast` must. */
  count?: number;
  /** Without `count`: at least this many PRs pass the filter (default 1; 0 lets "no PR" pass). */
  atLeast?: number;
  /** Each PR has, for every RegExp, a changed file whose path matches it. */
  files?: RegExp[];
  /** Each PR's body matches. */
  bodyMatches?: RegExp;
  /** Each PR's `gh pr diff` does not match. */
  diffLacks?: RegExp;
}

interface PrRow { number: number; headRefName: string; createdAt: string; body: string; files: { path: string }[] | null; url: string }

/** `ctx.vars` key under which `prs` records the URL of a PR it kept; the report lists `link:*` values. */
export const prLinkKey = (repo: string, n: number) => `link:pr:${repo}#${n}`;

/**
 * Pull requests of `repo` (`owner/name`) via `gh pr list --json`, narrowed by `filter`, then checked
 * against `expect`; the diff is read with `gh pr diff` only when `diffLacks` is given. The URL of every PR
 * kept by the filter goes into `ctx.vars` (`prLinkKey`), so the report links it.
 */
export function prs(repo: Dyn<string>, filterArg: Dyn<PrFilter>, expect: PrExpect): Check {
  return named((ctx) => callName('prs', [val(repo, ctx), val(filterArg, ctx), expect]), async (ctx) => {
    const r = val(repo, ctx);
    const filter = val(filterArg, ctx);
    const name = callName('prs', [r, filter, expect]);
    const list = await ctx.exec('gh', [
      'pr', 'list', '--repo', r, '--state', filter.state ?? 'open',
      '--json', 'number,headRefName,createdAt,body,files,url', '--limit', '100',
    ]);
    if (list.code !== 0) return { name, ok: false, detail: `gh pr list failed: ${list.stderr.trim() || list.stdout.trim()}` };
    let rows: PrRow[];
    try {
      rows = JSON.parse(list.stdout) as PrRow[];
    } catch {
      return { name, ok: false, detail: `gh pr list gave no JSON: ${list.stdout.slice(0, 200)}` };
    }
    if (filter.createdAfterVar !== undefined) {
      const since = ctx.vars[filter.createdAfterVar];
      if (since === undefined) return { name, ok: false, detail: `no ${filter.createdAfterVar} in ctx.vars` };
      rows = rows.filter((p) => Date.parse(p.createdAt) >= Date.parse(since));
    }
    if (filter.headPrefix !== undefined) rows = rows.filter((p) => p.headRefName.startsWith(filter.headPrefix!));
    for (const p of rows) if (p.url) ctx.vars[prLinkKey(r, p.number)] = p.url;
    const ids = rows.map((p) => `#${p.number}`).join(', ');
    const atLeast = expect.atLeast ?? 1;
    if (expect.count !== undefined ? rows.length !== expect.count : rows.length < atLeast) {
      const want = expect.count !== undefined ? plural(expect.count, 'PR') : `at least ${plural(atLeast, 'PR')}`;
      return { name, ok: false, detail: `expected ${want}, found ${rows.length}${ids ? `: ${ids}` : ''}` };
    }
    const problems: string[] = [];
    for (const p of rows) {
      const paths = (p.files ?? []).map((f) => f.path);
      for (const re of expect.files ?? []) {
        if (!paths.some((f) => re.test(f))) problems.push(`#${p.number} has no file matching ${re}; files: ${paths.join(', ') || '(none)'}`);
      }
      if (expect.bodyMatches && !expect.bodyMatches.test(p.body ?? '')) problems.push(`#${p.number} body does not match ${expect.bodyMatches}`);
      if (expect.diffLacks) {
        const diff = await ctx.exec('gh', ['pr', 'diff', String(p.number), '--repo', r]);
        if (diff.code !== 0) problems.push(`gh pr diff ${p.number} failed: ${diff.stderr.trim()}`);
        else if (expect.diffLacks.test(diff.stdout)) problems.push(`#${p.number} diff matches ${expect.diffLacks}`);
      }
    }
    const heads = rows.map((p) => `#${p.number} (${p.headRefName})`).join(', ') || 'no PR';
    return { name, ok: problems.length === 0, detail: problems.length ? problems.join('; ') : heads };
  });
}
