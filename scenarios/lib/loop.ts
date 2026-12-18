import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Check, CheckResult } from './checks.js';
import { ClaudeAuthError, type Exec, type GradeResult, type grade, type runTurn } from './claude.js';
import { verdictOf, type Attempt, type Outcome } from './report.js';
import type { Ctx, Scenario } from './scenario.js';
import { allowedTools, MAX_ATTEMPTS } from './tools.js';
import { SetupError, snapshot, VAR_ATTEMPT_START } from './workspace.js';

export interface LoopDeps {
  /** A fresh ctx (workspace, attempt folder) for attempt `n` of `s`; a `SetupError` is a runner setup failure. */
  makeCtx(s: Scenario, n: number): Promise<Ctx>;
  runTurn: typeof runTurn;
  grade: typeof grade;
  exec: Exec;
  log(line: string): void;
  /** True once the run is stopping (Ctrl-C): no new attempt or scenario starts. */
  stopping?: () => boolean;
}

/** The note of a scenario the loop did not start because the run is stopping. */
const INTERRUPTED = 'run interrupted';
/** The note of a scenario the loop did not start because Claude Code could not log in. */
const LOGIN_FAILED = 'claude login failed';

/** `ctx.vars` keys a scenario sets for later links of its chain. */
const RUN_PREFIX = 'run:';
/** `ctx.vars` keys whose values (PR URLs and the like) the report lists under the scenario. */
const LINK_PREFIX = 'link:';
/** `ctx.vars` key whose value becomes the outcome's note. */
const NOTE_KEY = 'note';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const firstLine = (s: string) => s.trim().split(/\r?\n/)[0] ?? '';

/** What one attempt found; written to `attempt.json` in its folder. */
interface AttemptRecord {
  id: string;
  n: number;
  ok: boolean;
  failure: string | null;
  checks: ({ turn: number } & CheckResult)[];
  grade: ({ turn: number } & GradeResult)[];
}

/** Marks a failure the loop must not retry (runner setup). */
class Final {
  constructor(readonly failure: string) {}
}

async function runChecks(checks: Check[], ctx: Ctx, turn: Parameters<Check>[1]): Promise<{ results: CheckResult[]; failed: CheckResult | null }> {
  const results: CheckResult[] = [];
  for (const [i, check] of checks.entries()) {
    let r: CheckResult;
    try {
      r = await check(ctx, turn);
    } catch (e) {
      r = { name: check.name || `#${i + 1}`, ok: false, detail: `threw ${message(e)}` };
    }
    results.push(r);
    if (!r.ok) return { results, failed: r };
  }
  return { results, failed: null };
}

/** Setup, then turns (agent) or steps (CLI-only); returns the failure text, or null on a pass. */
async function attemptBody(s: Scenario, ctx: Ctx, deps: LoopDeps, rec: AttemptRecord, start: string): Promise<string | null> {
  if (s.setup) {
    try {
      await s.setup(ctx);
    } catch (e) {
      if (e instanceof SetupError) throw new Final(`setup: ${e.message}`);
      return `scenario setup: threw ${message(e)}`;
    }
  }
  const before = async () => Object.assign(ctx.vars, await snapshot(ctx.ws.root), { [VAR_ATTEMPT_START]: start });

  if (!s.agent) {
    await before();
    let results: CheckResult[];
    try {
      results = s.steps ? await s.steps(ctx) : [];
    } catch (e) {
      if (e instanceof SetupError) throw new Final(`setup: ${e.message}`);
      return `steps: threw ${message(e)}`;
    }
    rec.checks.push(...results.map((r) => ({ turn: 0, ...r })));
    const failed = results.find((r) => !r.ok);
    return failed ? `check ${failed.name}: ${failed.detail}` : null;
  }

  const sessionId = randomUUID();
  const turns = s.turns ?? [];
  /** One turn; null when it passed. Anything it throws (snapshot, prompt, claude) the caller reports as `turn N: threw …`. */
  const turnBody = async (t: (typeof turns)[number], n: number, isFirst: boolean): Promise<string | null> => {
    await before();
    const prompt = typeof t.prompt === 'function' ? t.prompt(ctx) : t.prompt;
    const result = await deps.runTurn(deps.exec, {
      cwd: ctx.ws.root,
      prompt,
      sessionId,
      first: isFirst,
      tools: allowedTools(ctx.version, s.group === 'shared'),
      logFile: join(ctx.attemptDir, `turn-${n}.jsonl`),
    });
    if (result.timedOut) return `timeout after turn ${n}`;
    // A turn Claude itself failed proves nothing, even if checks that look for "no change" would pass.
    if (result.error !== null) return `turn ${n}: claude reported an error: ${firstLine(result.error)}`;
    if (result.exitCode !== 0 && !result.answer) return `turn ${n}: claude exited ${result.exitCode}`;

    const { results, failed } = await runChecks(t.checks, ctx, result);
    rec.checks.push(...results.map((r) => ({ turn: n, ...r })));
    if (failed) return `turn ${n}, check ${failed.name}: ${failed.detail}`;

    if (t.rubric?.length) {
      let extras: Record<string, string> = {};
      try {
        if (t.extras) extras = await t.extras(ctx, result);
      } catch (e) {
        return `turn ${n}, extras: threw ${message(e)}`;
      }
      const g = await deps.grade(deps.exec, {
        cwd: ctx.runDir,
        rubric: t.rubric,
        prompt,
        answer: result.answer,
        extras,
        logFile: join(ctx.attemptDir, `grade-${n}.json`),
      });
      rec.grade.push({ turn: n, ...g });
      if (!g.pass) {
        const first = g.failed[0];
        return first ? `turn ${n}, rubric "${first.line}": ${first.observed}` : `turn ${n}, rubric: ${g.reason}`;
      }
    }
    return null;
  };

  for (const [i, t] of turns.entries()) {
    const n = i + 1;
    let failure: string | null;
    try {
      failure = await turnBody(t, n, i === 0);
    } catch (e) {
      if (e instanceof ClaudeAuthError) throw e;
      failure = `turn ${n}: threw ${message(e)}`;
    }
    if (failure !== null) return failure;
  }
  return null;
}

/** `loginFailed`: Claude Code could not log in, so the run stops after this scenario. */
interface ScenarioRun { attempts: Attempt[]; links: string[]; note: string; loginFailed: boolean }

/** Every attempt of one scenario: agent scenarios retry up to MAX_ATTEMPTS; CLI-only, setup and login failures never do. */
async function runScenario(s: Scenario, deps: LoopDeps, runVars: Record<string, string>, label = s.id): Promise<ScenarioRun> {
  const attempts: Attempt[] = [];
  let links: string[] = [];
  let note = '';
  let loginFailed = false;
  const max = s.agent ? MAX_ATTEMPTS : 1;
  for (let n = 1; n <= max; n++) {
    if (deps.stopping?.()) break;
    deps.log(`${label}  attempt ${n}/${max} ...`);
    const start = new Date().toISOString();
    const rec: AttemptRecord = { id: s.id, n, ok: false, failure: null, checks: [], grade: [] };
    let ctx: Ctx | null = null;
    let final = false;
    try {
      ctx = await deps.makeCtx(s, n);
      Object.assign(ctx.vars, runVars);
      rec.failure = await attemptBody(s, ctx, deps, rec, start);
    } catch (e) {
      if (e instanceof ClaudeAuthError) {
        rec.failure = `${LOGIN_FAILED}: ${firstLine(e.message)}`;
        final = true;
        loginFailed = true;
      } else if (e instanceof Final) {
        rec.failure = e.failure;
        final = true;
      } else if (!ctx || e instanceof SetupError) {
        // makeCtx is the runner's own setup: any failure there is a setup failure.
        rec.failure = `setup: ${message(e)}`;
        final = true;
      } else {
        rec.failure = `threw ${message(e)}`;
      }
    }
    rec.ok = rec.failure === null;
    if (ctx) {
      for (const [k, v] of Object.entries(ctx.vars)) if (k.startsWith(RUN_PREFIX)) runVars[k] = v;
      links = [...new Set(Object.entries(ctx.vars).filter(([k]) => k.startsWith(LINK_PREFIX)).map(([, v]) => v))];
      note = ctx.vars[NOTE_KEY] ?? '';
      // a failed write loses only attempt.json: the report and the run-log rows are still written
      try {
        await mkdir(ctx.attemptDir, { recursive: true });
        await writeFile(join(ctx.attemptDir, 'attempt.json'), JSON.stringify(rec, null, 2) + '\n');
      } catch (e) {
        deps.log(`${label}  attempt ${n}: could not write attempt.json: ${message(e)}`);
      }
    }
    attempts.push({ n, ok: rec.ok, failure: rec.failure, dir: ctx?.attemptDir ?? '' });
    deps.log(`${label}  attempt ${n}: ${rec.ok ? 'pass' : rec.failure}`);
    if (rec.ok || final) break;
  }
  return { attempts, links, note, loginFailed };
}

/**
 * Runs `scenarios` in order and returns one outcome each. A scenario whose `after` predecessor failed (or was not
 * run) is `not run`, noting the chain link that failed. Predecessors in `asSetup` (from `chainOrder`) run just
 * before the first scenario that needs them; their outcomes are not returned.
 */
export async function runAll(scenarios: Scenario[], deps: LoopDeps, asSetup: Scenario[] = []): Promise<Outcome[]> {
  const byId = new Map([...scenarios, ...asSetup].map((s) => [s.id, s]));
  const setupIds = new Set(asSetup.map((s) => s.id));
  const runVars: Record<string, string> = {};
  /** Scenario id -> null when it passed, else the note its chain successors get. */
  const done = new Map<string, string | null>();
  const outcomes: Outcome[] = [];
  let loginFailed = false;

  const blockedBy = (s: Scenario): string | null =>
    loginFailed ? LOGIN_FAILED : deps.stopping?.() ? INTERRUPTED : s.after && byId.has(s.after) ? (done.get(s.after) ?? null) : null;

  const runSetup = async (s: Scenario): Promise<void> => {
    if (done.has(s.id)) return;
    const pred = s.after ? byId.get(s.after) : undefined;
    if (pred && setupIds.has(pred.id)) await runSetup(pred);
    const blocked = blockedBy(s);
    if (blocked) {
      deps.log(`${s.id}  (setup) not run: ${blocked}`);
      done.set(s.id, blocked);
      return;
    }
    const r = await runScenario(s, deps, runVars, `${s.id} (setup)`);
    if (r.loginFailed) loginFailed = true;
    done.set(s.id, verdictOf(r.attempts) === 'fail' ? `${s.id} failed as setup` : null);
  };

  for (const s of scenarios) {
    const t0 = Date.now();
    const pred = s.after ? byId.get(s.after) : undefined;
    if (pred && setupIds.has(pred.id)) await runSetup(pred);
    const blocked = blockedBy(s);
    if (blocked) {
      deps.log(`${s.id}  not run: ${blocked}`);
      done.set(s.id, blocked);
      outcomes.push({ id: s.id, title: s.title, verdict: 'not run', attempts: [], note: blocked, links: [], ms: 0 });
      continue;
    }
    const r = await runScenario(s, deps, runVars);
    if (r.loginFailed) loginFailed = true;
    const verdict = verdictOf(r.attempts);
    done.set(s.id, verdict === 'fail' ? `${s.id} failed` : null);
    outcomes.push({ id: s.id, title: s.title, verdict, attempts: r.attempts, note: r.note, links: r.links, ms: Date.now() - t0 });
  }
  return outcomes;
}

/**
 * The selected scenarios in file order (`run`) and the unselected predecessors their `after` chains need
 * (`asSetup`, in chain order). Agent predecessors cannot be replayed as setup, so they are an error.
 */
export function chainOrder(scenarios: Scenario[], selected: string[]): { run: Scenario[]; asSetup: Scenario[] } {
  const byId = new Map(scenarios.map((s) => [s.id, s]));
  for (const id of selected) if (!byId.has(id)) throw new Error(`unknown scenario ${id}`);
  const chosen = new Set(selected);
  const needed = new Set<string>();
  for (const id of selected) {
    let cur = byId.get(id)!;
    const seen = new Set([cur.id]);
    while (cur.after) {
      const pred = byId.get(cur.after);
      if (!pred) throw new Error(`${cur.id} runs after unknown scenario ${cur.after}`);
      if (seen.has(pred.id)) throw new Error(`chain loop at ${pred.id}`);
      seen.add(pred.id);
      if (!chosen.has(pred.id)) {
        if (pred.agent) throw new Error(`${pred.id} is an agent scenario and cannot run as setup for ${id}; select it too`);
        needed.add(pred.id);
      }
      cur = pred;
    }
  }
  return {
    run: scenarios.filter((s) => chosen.has(s.id)),
    asSetup: scenarios.filter((s) => needed.has(s.id)),
  };
}
