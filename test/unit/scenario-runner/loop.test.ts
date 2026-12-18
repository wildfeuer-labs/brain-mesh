import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { CheckResult } from '../../../scenarios/lib/checks.js';
import { ClaudeAuthError, type Exec, type GradeResult, type TurnResult, type grade as realGrade, type runTurn as realRunTurn } from '../../../scenarios/lib/claude.js';
import { scratchNames } from '../../../scenarios/lib/github.js';
import { chainOrder, runAll } from '../../../scenarios/lib/loop.js';
import type { Ctx, Scenario, Turn } from '../../../scenarios/lib/scenario.js';
import { SetupError, VAR_ATTEMPT_START, VAR_HEAD_BEFORE, type Bm } from '../../../scenarios/lib/workspace.js';
import { tempDir } from '../../helpers/fixtures.js';
import { git } from '../../helpers/workspace.js';

let root: string;
let runDir: string;

beforeEach(async () => {
  root = await tempDir('loop ws-');
  await git(root, 'init', '-q');
  runDir = await tempDir('loop run-');
});

const noBm: Bm = async () => {
  throw new Error('bm not expected');
};
const noExec: Exec = async () => {
  throw new Error('exec not expected');
};

const turnResult = (o: Partial<TurnResult> = {}): TurnResult => ({
  sessionId: 's',
  answer: 'an answer',
  toolCalls: [],
  init: null,
  timedOut: false,
  exitCode: 0,
  error: null,
  ...o,
});

const ok = (name: string): CheckResult => ({ name, ok: true, detail: '' });
const bad = (name: string, detail: string): CheckResult => ({ name, ok: false, detail });

type TurnArgs = Parameters<typeof realRunTurn>[1];
type GradeArgs = Parameters<typeof realGrade>[1];

/** Fake deps; `turns` and `grades` answer calls in order (the last one repeats). */
function fakes(o: { turns?: (TurnResult | Error)[]; grades?: GradeResult[]; makeCtx?: (s: Scenario, n: number) => Promise<Ctx> } = {}) {
  const calls = { makeCtx: [] as [string, number][], turns: [] as TurnArgs[], grades: [] as GradeArgs[], log: [] as string[] };
  const turns = o.turns ?? [turnResult()];
  const grades = o.grades ?? [{ pass: true, failed: [], reason: 'fine' }];
  const deps = {
    makeCtx: async (s: Scenario, n: number): Promise<Ctx> => {
      calls.makeCtx.push([s.id, n]);
      if (o.makeCtx) return o.makeCtx(s, n);
      const attemptDir = join(runDir, s.id, `attempt-${n}`);
      await mkdir(attemptDir, { recursive: true });
      return {
        version: '1.2.3',
        login: 'me',
        today: '2026-12-07',
        stamp: '20261207-1200',
        sandbox: 'brain-sandbox-20261207-1200',
        registryUrl: 'https://example.invalid/registry',
        names: scratchNames('20261207-1200', 'me'),
        scratch: { create: async () => {}, record: async () => {} },
        ws: { root, bare: '', seedHead: '' },
        attemptDir,
        runDir,
        bm: noBm,
        exec: noExec,
        vars: {},
      };
    },
    runTurn: (async (_exec: Exec, a: TurnArgs) => {
      calls.turns.push(a);
      const t = turns[Math.min(calls.turns.length - 1, turns.length - 1)]!;
      if (t instanceof Error) throw t;
      return t;
    }) as typeof realRunTurn,
    grade: (async (_exec: Exec, a: GradeArgs) => {
      calls.grades.push(a);
      return grades[Math.min(calls.grades.length - 1, grades.length - 1)]!;
    }) as typeof realGrade,
    exec: noExec,
    log: (line: string) => {
      calls.log.push(line);
    },
  };
  return { deps, calls };
}

/** A check that answers from `results` by attempt (the last one repeats). */
function checkSeq(results: CheckResult[]) {
  let i = 0;
  return async () => results[Math.min(i++, results.length - 1)]!;
}

const agent = (id: string, turns: Turn[], more: Partial<Scenario> = {}): Scenario => ({
  id,
  title: `${id} title`,
  group: 'personal',
  agent: true,
  turns,
  ...more,
});

const cli = (id: string, steps: Scenario['steps'], more: Partial<Scenario> = {}): Scenario => ({
  id,
  title: `${id} title`,
  group: 'registry',
  agent: false,
  steps,
  ...more,
});

describe('runAll', () => {
  it('pass first time', async () => {
    const { deps, calls } = fakes();
    const [o] = await runAll([agent('P1', [{ prompt: 'hi', checks: [checkSeq([ok('a')])], rubric: ['L'] }])], deps);
    expect(o!.verdict).toBe('pass');
    expect(o!.attempts).toHaveLength(1);
    expect(o!.attempts[0]).toMatchObject({ n: 1, ok: true, failure: null });
    expect(calls.turns[0]).toMatchObject({ cwd: root, prompt: 'hi', first: true });
    expect(calls.turns[0]!.tools).not.toMatch(/Agent/);
    expect(calls.turns[0]!.logFile).toBe(join(runDir, 'P1', 'attempt-1', 'turn-1.jsonl'));
    expect(calls.grades[0]).toMatchObject({ cwd: runDir, rubric: ['L'], prompt: 'hi', answer: 'an answer' });
    expect(calls.grades[0]!.logFile).toBe(join(runDir, 'P1', 'attempt-1', 'grade-1.json'));
    const written = JSON.parse(await readFile(join(runDir, 'P1', 'attempt-1', 'attempt.json'), 'utf8'));
    expect(written).toMatchObject({ n: 1, ok: true, failure: null });
    expect(written.checks).toEqual([{ turn: 1, name: 'a', ok: true, detail: '' }]);
    expect(written.grade).toEqual([{ turn: 1, pass: true, failed: [], reason: 'fine' }]);
    expect(calls.log.length).toBeGreaterThanOrEqual(2);
  });

  it('exact check fails, then passes', async () => {
    const { deps } = fakes();
    const s = agent('P2', [{ prompt: 'hi', checks: [checkSeq([bad('note', 'no new file'), ok('note')])] }]);
    const [o] = await runAll([s], deps);
    expect(o!.verdict).toBe('partial');
    expect(o!.attempts.map((a) => a.failure)).toEqual(['turn 1, check note: no new file', null]);
    expect(o!.attempts[0]!.dir).toBe(join(runDir, 'P2', 'attempt-1'));
  });

  it('rubric fails', async () => {
    const { deps } = fakes({
      grades: [
        { pass: true, failed: [], reason: 'ok' },
        { pass: false, failed: [{ line: 'L1: cites the note', observed: 'no citation' }], reason: 'missing' },
        { pass: true, failed: [], reason: 'ok' },
      ],
    });
    const s = agent('P3', [
      { prompt: 'one', checks: [], rubric: ['L1'] },
      { prompt: 'two', checks: [], rubric: ['L1: cites the note'] },
    ]);
    const [o] = await runAll([s], deps);
    expect(o!.verdict).toBe('partial');
    expect(o!.attempts[0]!.failure).toBe('turn 2, rubric "L1: cites the note": no citation');
  });

  it('a failed grade with no failed lines uses the reason', async () => {
    const { deps } = fakes({ grades: [{ pass: false, failed: [], reason: 'grader timed out' }, { pass: true, failed: [], reason: '' }] });
    const [o] = await runAll([agent('P3b', [{ prompt: 'one', checks: [], rubric: ['L1'] }])], deps);
    expect(o!.attempts[0]!.failure).toBe('turn 1, rubric: grader timed out');
  });

  it('grader not called when an exact check fails', async () => {
    const { deps, calls } = fakes();
    const s = agent('P4', [{ prompt: 'hi', checks: [checkSeq([bad('x', 'nope')])], rubric: ['L1'] }]);
    const [o] = await runAll([s], deps);
    expect(o!.verdict).toBe('fail');
    expect(o!.attempts).toHaveLength(2);
    expect(calls.grades).toHaveLength(0);
  });

  it('a turn Claude reports as an error fails even when its checks pass', async () => {
    const { deps, calls } = fakes({ turns: [turnResult({ answer: 'API Error: 500', error: 'API Error: 500' })] });
    const [o] = await runAll([agent('P4d', [{ prompt: 'hi', checks: [checkSeq([ok('nothing changed')])], rubric: ['L1'] }])], deps);
    expect(o!.verdict).toBe('fail');
    expect(o!.attempts.map((a) => a.failure)).toEqual(['turn 1: claude reported an error: API Error: 500', 'turn 1: claude reported an error: API Error: 500']);
    expect(calls.grades).toHaveLength(0);
  });

  it('a failed claude login stops the run: no retry, later scenarios not run', async () => {
    const { deps, calls } = fakes({ turns: [new ClaudeAuthError('Failed to authenticate: run claude auth login')] });
    const outcomes = await runAll([agent('P5', [{ prompt: 'hi', checks: [] }]), cli('R1', async () => [ok('x')]), agent('P6', [{ prompt: 'hi', checks: [] }])], deps);
    expect(outcomes.map((x) => x.verdict)).toEqual(['fail', 'not run', 'not run']);
    expect(outcomes[0]!.attempts).toHaveLength(1);
    expect(outcomes[0]!.attempts[0]!.failure).toBe('claude login failed: Failed to authenticate: run claude auth login');
    expect(outcomes[1]!.note).toBe('claude login failed');
    expect(calls.turns).toHaveLength(1);
  });

  it('a grader whose login failed stops the run too', async () => {
    const { deps } = fakes();
    deps.grade = (async () => {
      throw new ClaudeAuthError('Failed to authenticate');
    }) as typeof realGrade;
    const outcomes = await runAll([agent('P7', [{ prompt: 'hi', checks: [], rubric: ['L1'] }]), agent('P8', [{ prompt: 'hi', checks: [] }])], deps);
    expect(outcomes.map((x) => [x.verdict, x.attempts.length])).toEqual([['fail', 1], ['not run', 0]]);
  });

  it('stops at the first failing check', async () => {
    const { deps } = fakes();
    let second = 0;
    const s = agent('P4b', [
      {
        prompt: 'hi',
        checks: [checkSeq([bad('first', 'f'), ok('first')]), async () => (second++, ok('second'))],
      },
    ]);
    await runAll([s], deps);
    expect(second).toBe(1);
  });

  it('grader not called when the turn has no rubric', async () => {
    const { deps, calls } = fakes();
    await runAll([agent('P4c', [{ prompt: 'hi', checks: [] }])], deps);
    expect(calls.grades).toHaveLength(0);
  });

  it('CLI-only scenario never retries', async () => {
    const { deps, calls } = fakes();
    const s = cli('R0', async () => [ok('init'), bad('publish', 'exit 1'), bad('later', 'x')]);
    const [o] = await runAll([s], deps);
    expect(o!.verdict).toBe('fail');
    expect(o!.attempts).toHaveLength(1);
    expect(o!.attempts[0]!.failure).toBe('check publish: exit 1');
    expect(calls.turns).toHaveLength(0);
  });

  it('setup error never retries', async () => {
    const { deps, calls } = fakes({
      makeCtx: async () => {
        throw new SetupError('doctor: 1 error');
      },
    });
    const [o] = await runAll([agent('P5', [{ prompt: 'hi', checks: [] }])], deps);
    expect(o!.verdict).toBe('fail');
    expect(o!.attempts).toHaveLength(1);
    expect(o!.attempts[0]!.failure).toBe('setup: doctor: 1 error');
    expect(calls.makeCtx).toEqual([['P5', 1]]);
  });

  it("a scenario's setup throwing SetupError is a setup failure", async () => {
    const { deps } = fakes();
    const s = agent('P5b', [{ prompt: 'hi', checks: [] }], {
      setup: async () => {
        throw new SetupError('seed copy failed');
      },
    });
    const [o] = await runAll([s], deps);
    expect(o!.attempts).toHaveLength(1);
    expect(o!.attempts[0]!.failure).toBe('setup: seed copy failed');
  });

  it("a scenario's setup throwing another error fails the attempt and retries", async () => {
    const { deps } = fakes();
    let n = 0;
    const s = agent('P5c', [{ prompt: 'hi', checks: [] }], {
      setup: async () => {
        if (n++ === 0) throw new Error('boom');
      },
    });
    const [o] = await runAll([s], deps);
    expect(o!.verdict).toBe('partial');
    expect(o!.attempts[0]!.failure).toBe('scenario setup: threw boom');
  });

  it('a throwing check becomes a failed check', async () => {
    const { deps } = fakes();
    let n = 0;
    const throwing = async () => {
      if (n++ === 0) throw new Error('ENOENT x.md');
      return ok('fine');
    };
    const [o] = await runAll([agent('P6', [{ prompt: 'hi', checks: [throwing] }])], deps);
    expect(o!.verdict).toBe('partial');
    expect(o!.attempts[0]!.failure).toBe('turn 1, check throwing: threw ENOENT x.md');
  });

  it('throwing steps and extras fail instead of crashing the run', async () => {
    const { deps } = fakes();
    const steps = cli('R9', async () => {
      throw new Error('gh down');
    });
    const extras = agent('P7', [
      {
        prompt: 'hi',
        checks: [],
        rubric: ['L1'],
        extras: async () => {
          throw new Error('no log');
        },
      },
    ]);
    const [a, b] = await runAll([steps, extras], deps);
    expect(a!.attempts[0]!.failure).toBe('steps: threw gh down');
    expect(b!.attempts[0]!.failure).toBe('turn 1, extras: threw no log');
  });

  it('a throw from the prompt, the snapshot or claude names the turn', async () => {
    const { deps } = fakes();
    const throwingTurn = { ...deps, runTurn: (async () => { throw new Error('spawn claude ENOENT'); }) as typeof realRunTurn };
    const [a] = await runAll([agent('P13', [{ prompt: 'hi', checks: [] }])], throwingTurn);
    expect(a!.attempts.map((x) => x.failure)).toEqual(Array(2).fill('turn 1: threw spawn claude ENOENT'));
    const prompt = () => {
      throw new Error('no var x');
    };
    const [b] = await runAll([agent('P14', [{ prompt: 'hi', checks: [] }, { prompt, checks: [] }])], deps);
    expect(b!.attempts[0]!.failure).toBe('turn 2: threw no var x');
  });

  it('a timed-out turn fails the attempt and retries', async () => {
    const { deps, calls } = fakes({ turns: [turnResult({ timedOut: true, answer: '' }), turnResult()] });
    const [o] = await runAll([agent('P8', [{ prompt: 'hi', checks: [checkSeq([ok('a')])] }])], deps);
    expect(o!.attempts.map((a) => a.failure)).toEqual(['timeout after turn 1', null]);
    expect(o!.verdict).toBe('partial');
    expect(calls.turns).toHaveLength(2);
  });

  it('a non-zero exit with no answer fails the turn', async () => {
    const { deps } = fakes({ turns: [turnResult({ exitCode: 1, answer: '' }), turnResult()] });
    const [o] = await runAll([agent('P9', [{ prompt: 'hi', checks: [] }])], deps);
    expect(o!.attempts[0]!.failure).toBe('turn 1: claude exited 1');
  });

  it('turns share one session id per attempt and snapshot vars before every turn', async () => {
    const seen: Record<string, string>[] = [];
    const { deps, calls } = fakes();
    const snap = async (ctx: Ctx) => (seen.push({ ...ctx.vars }), ok('snap'));
    const s = agent('P10', [
      { prompt: 'one', checks: [snap] },
      { prompt: (ctx) => `two ${ctx.sandbox}`, checks: [snap] },
    ], { group: 'shared' });
    await runAll([s], deps);
    expect(calls.turns.map((t) => t.first)).toEqual([true, false]);
    expect(calls.turns[0]!.sessionId).toBe(calls.turns[1]!.sessionId);
    expect(calls.turns[1]!.prompt).toBe('two brain-sandbox-20261207-1200');
    expect(calls.turns[1]!.tools).toMatch(/ Agent$/);
    expect(calls.turns[1]!.logFile).toBe(join(runDir, 'P10', 'attempt-1', 'turn-2.jsonl'));
    expect(seen[0]).toHaveProperty(VAR_HEAD_BEFORE);
    expect(seen[0]![VAR_ATTEMPT_START]).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(seen[1]![VAR_ATTEMPT_START]).toBe(seen[0]![VAR_ATTEMPT_START]);
  });

  it('every attempt gets its own ctx', async () => {
    const { deps, calls } = fakes();
    const s = agent('P11', [{ prompt: 'hi', checks: [checkSeq([bad('a', 'x'), ok('a')])] }]);
    await runAll([s], deps);
    expect(calls.makeCtx).toEqual([
      ['P11', 1],
      ['P11', 2],
    ]);
    expect(new Set(calls.turns.map((t) => t.sessionId)).size).toBe(2);
  });

  it('once the run is stopping, no new attempt or scenario starts', async () => {
    let stopping = false;
    const { deps, calls } = fakes({ turns: [turnResult({ timedOut: true, answer: '' })] });
    const stopAfterFirst = {
      ...deps,
      stopping: () => stopping,
      runTurn: (async (exec: Exec, a: TurnArgs) => {
        stopping = true;
        return deps.runTurn(exec, a);
      }) as typeof realRunTurn,
    };
    const out = await runAll([agent('P12', [{ prompt: 'hi', checks: [] }]), cli('M1', async () => [ok('x')], { group: 'mounts' })], stopAfterFirst);
    expect(calls.turns).toHaveLength(1);
    expect(calls.makeCtx).toEqual([['P12', 1]]);
    expect(out.map((o) => [o.id, o.verdict, o.note])).toEqual([
      ['P12', 'fail', ''],
      ['M1', 'not run', 'run interrupted'],
    ]);
  });

  it('a failed attempt.json write is logged and the run goes on', async () => {
    const base = fakes().deps;
    const { deps, calls } = fakes({
      makeCtx: async (s, n) => {
        // attemptDir is a file, so attempt.json cannot be written under it
        const file = join(runDir, `${s.id} not a folder`);
        await writeFile(file, 'x');
        return { ...(await base.makeCtx(s, n)), attemptDir: file };
      },
    });
    const out = await runAll([cli('M1', async () => [ok('x')], { group: 'mounts' }), cli('M2', async () => [ok('x')], { group: 'mounts' })], deps);
    expect(out.map((o) => o.verdict)).toEqual(['pass', 'pass']);
    expect(calls.log.filter((l) => l.includes('could not write attempt.json'))).toHaveLength(2);
  });

  it('chain: a failed link marks the rest not run', async () => {
    const { deps } = fakes();
    const all = [
      cli('R1a', async () => [bad('publish', 'exit 1')]),
      cli('R2', async () => [ok('x')], { after: 'R1a' }),
      cli('R3', async () => [ok('x')], { after: 'R2' }),
      agent('R4', [{ prompt: 'hi', checks: [] }], { after: 'R3' }),
      cli('M1', async () => [ok('x')], { group: 'mounts' }),
    ];
    const out = await runAll(all, deps);
    expect(out.map((o) => [o.id, o.verdict, o.note])).toEqual([
      ['R1a', 'fail', ''],
      ['R2', 'not run', 'R1a failed'],
      ['R3', 'not run', 'R1a failed'],
      ['R4', 'not run', 'R1a failed'],
      ['M1', 'pass', ''],
    ]);
  });

  it('chain state: run: vars carry over, link: vars become links, note becomes the note', async () => {
    const { deps } = fakes();
    let seenInR2 = '';
    const all = [
      cli('R1a', async (ctx) => {
        ctx.vars['run:registry'] = 'reg-1';
        ctx.vars['link:pr'] = 'https://github.com/x/y/pull/1';
        ctx.vars.note = 'published';
        ctx.vars.scratch = 'not carried';
        return [ok('x')];
      }),
      cli('R2', async (ctx) => {
        seenInR2 = `${ctx.vars['run:registry']}|${ctx.vars.scratch ?? ''}`;
        return [ok('x')];
      }, { after: 'R1a' }),
    ];
    const [a, b] = await runAll(all, deps);
    expect(a!.links).toEqual(['https://github.com/x/y/pull/1']);
    expect(a!.note).toBe('published');
    expect(b!.links).toEqual([]);
    expect(seenInR2).toBe('reg-1|');
  });

  it('--only R3 runs R1a and R2 as setup', async () => {
    const ran: string[] = [];
    const step = (id: string) => async (ctx: Ctx) => {
      ran.push(id);
      if (id === 'R1a') ctx.vars['run:x'] = 'from R1a';
      if (id === 'R3') ran.push(ctx.vars['run:x'] ?? '');
      return [ok(id)];
    };
    const all = [
      cli('R1a', step('R1a')),
      cli('R2', step('R2'), { after: 'R1a' }),
      cli('R3', step('R3'), { after: 'R2' }),
      cli('R4', step('R4'), { after: 'R3' }),
    ];
    const order = chainOrder(all, ['R3']);
    expect(order.run.map((s) => s.id)).toEqual(['R3']);
    expect(order.asSetup.map((s) => s.id)).toEqual(['R1a', 'R2']);
    const { deps } = fakes();
    const out = await runAll(order.run, deps, order.asSetup);
    expect(ran).toEqual(['R1a', 'R2', 'R3', 'from R1a']);
    expect(out.map((o) => [o.id, o.verdict])).toEqual([['R3', 'pass']]);
  });

  it('a predecessor that fails as setup marks the selected scenario not run', async () => {
    const all = [
      cli('R1a', async () => [bad('publish', 'exit 1')]),
      cli('R2', async () => [ok('x')], { after: 'R1a' }),
      cli('R3', async () => [ok('x')], { after: 'R2' }),
    ];
    const order = chainOrder(all, ['R3']);
    const { deps } = fakes();
    const out = await runAll(order.run, deps, order.asSetup);
    expect(out.map((o) => [o.id, o.verdict, o.note])).toEqual([['R3', 'not run', 'R1a failed as setup']]);
  });

  it('runs setup predecessors where the chain needs them', () => {
    const all = [
      cli('R1a', async () => []),
      cli('R2', async () => [], { after: 'R1a' }),
      cli('R3', async () => [], { after: 'R2' }),
      cli('R4', async () => [], { after: 'R3' }),
      cli('M1', async () => []),
    ];
    const order = chainOrder(all, ['M1', 'R4', 'R2']);
    expect(order.run.map((s) => s.id)).toEqual(['R2', 'R4', 'M1']);
    expect(order.asSetup.map((s) => s.id)).toEqual(['R1a', 'R3']);
  });

  it('chainOrder refuses an agent predecessor as setup', () => {
    const all = [agent('P1', [{ prompt: 'x', checks: [] }]), cli('R2', async () => [], { after: 'P1' })];
    expect(() => chainOrder(all, ['R2'])).toThrow(/P1/);
  });
});
