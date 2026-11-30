import { describe, expect, it } from 'vitest';
import { runChecks } from '../../../src/doctor/run.js';
import { planGenerated } from '../../../src/generate/plan.js';
import { loadWorkspace } from '../../../src/workspace/load.js';
import { fullWorkspace } from '../../helpers/workspace.js';

/** Pins what `doctor` says about a schema-1 brain, so the schema-2 work cannot change it. */
describe('schema-1 baseline', () => {
  it('doctor reports the same errors and warnings on the full workspace', async () => {
    const ws = await loadWorkspace(await fullWorkspace());
    const findings = runChecks(ws)
      .filter((f) => f.severity === 'error' || f.severity === 'warning')
      .map((f) => ({ code: f.code, brain: f.brain, path: f.path }));
    await expect(`${JSON.stringify(findings, null, 2)}\n`).toMatchFileSnapshot('__snapshots__/schema1-baseline.json');
  });

  it('plans no generated file that differs from disk', async () => {
    const ws = await loadWorkspace(await fullWorkspace());
    expect(planGenerated(ws).files.filter((f) => f.next !== f.current).map((f) => f.path)).toEqual([]);
  });
});
