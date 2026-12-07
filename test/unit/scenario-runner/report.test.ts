import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appendRunLog, reportText, runLogRows, verdictOf, type Attempt, type Outcome } from '../../../scenarios/lib/report.js';
import { BY_HAND } from '../../../scenarios/lib/tools.js';

const ok = (n: number): Attempt => ({ n, ok: true, failure: null, dir: `d${n}` });
const bad = (n: number, failure = 'boom'): Attempt => ({ n, ok: false, failure, dir: `d${n}` });
const run = { version: '0.4.0', claude: '2.1.0', gh: '2.60.0', model: 'm', init: 'project,local', ms: 125_000, deleted: ['a/x'], kept: [] };
const outcome = (o: Partial<Outcome>): Outcome => ({ id: 'P3', title: 't', verdict: 'pass', attempts: [ok(1)], note: '', links: [], ms: 1000, ...o });

describe('report', () => {
  it('verdicts', () => {
    expect(verdictOf([ok(1)])).toBe('pass');
    expect(verdictOf([bad(1), ok(2)])).toBe('partial');
    expect(verdictOf([bad(1), bad(2), ok(3)])).toBe('partial');
    expect(verdictOf([bad(1), bad(2), bad(3)])).toBe('fail');
    expect(verdictOf([bad(1)])).toBe('fail');
  });

  it('partial lists every failed attempt', () => {
    const f = "turn 2, check onlyChangedUnder('brains/personal/'): also changed AGENTS.md";
    const text = reportText(run, [outcome({ verdict: 'partial', attempts: [bad(1, f), ok(2)] })]);
    expect(text).toContain('P3  partial  (passed on attempt 2)');
    const i = text.indexOf('P3  partial');
    const rest = text.slice(i);
    expect(rest.indexOf(`  attempt 1: ${f}`)).toBeGreaterThan(0);
    expect(rest.indexOf('  attempt 2: pass')).toBeGreaterThan(rest.indexOf('  attempt 1:'));
    expect(rest.indexOf('  look at: d1')).toBeGreaterThan(rest.indexOf('  attempt 2: pass'));
  });

  it('no look-at line for an attempt without a folder (its ctx was never made)', () => {
    const text = reportText(run, [outcome({ verdict: 'fail', attempts: [{ n: 1, ok: false, failure: 'setup: boom', dir: '' }] })]);
    expect(text).toContain('  attempt 1: setup: boom');
    expect(text).not.toContain('look at');
  });

  it('report lists by-hand items', () => {
    const text = reportText(run, []);
    expect(text).toContain('By hand (not run by this script):');
    for (const b of BY_HAND) expect(text).toContain(`  ${b.id}  ${b.what}`);
    expect(text).toContain('2m 5s');
  });

  it('not run', () => {
    const rows = runLogRows('2026-12-07', '0.4.0', [outcome({ id: 'R2', verdict: 'not run', attempts: [], note: 'R1a failed' })]);
    expect(rows).toEqual(['| 2026-12-07 | 0.4.0 | R2 | not run | R1a failed |']);
  });

  it('row escapes pipes and flattens newlines', () => {
    const row = runLogRows('2026-12-07', '0.4.0', [outcome({ verdict: 'fail', attempts: [bad(1, 'a | b\nc')] })])[0]!;
    expect(row).toContain('a \\| b c');
    expect(row.split(/(?<!\\)\|/)).toHaveLength(7);
  });

  it('appendRunLog inserts after the last row', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rl-'));
    const file = join(dir, 's.md');
    await writeFile(file, '# S\n\n## Run log\n\n| Date | V |\n| --- | --- |\n| a | 1 |\n| b | 2 |\n');
    await appendRunLog(file, ['| c | 3 |', '| d | 4 |']);
    const out = await readFile(file, 'utf8');
    expect(out).toBe('# S\n\n## Run log\n\n| Date | V |\n| --- | --- |\n| a | 1 |\n| b | 2 |\n| c | 3 |\n| d | 4 |\n');
  });

  it('appendRunLog throws without a Run log table', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rl-'));
    const file = join(dir, 's.md');
    await writeFile(file, '# S\n');
    await expect(appendRunLog(file, ['| x |'])).rejects.toThrow(/Run log/);
  });
});
