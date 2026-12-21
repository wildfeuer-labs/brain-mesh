import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runChecks } from '../../../src/doctor/run.js';
import { planGenerated } from '../../../src/generate/plan.js';
import { loadWorkspace } from '../../../src/workspace/load.js';
import { fullWorkspace, writeFiles } from '../../helpers/workspace.js';

const BRAIN = 'brains/brain-team-platform';

/** Pins what `doctor` and the generators say about a schema-2 brain, so the schema-3 work cannot change it. */
async function schema2Workspace(): Promise<string> {
  const root = await fullWorkspace();
  const manifest = join(root, ...BRAIN.split('/'), 'brain.yaml');
  await writeFile(manifest, (await readFile(manifest, 'utf8')).replace(/^schema: 1$/m, 'schema: 2'));
  await writeFiles(root, {
    [`${BRAIN}/types/runbook.yaml`]: 'description: A runbook.\nfields:\n  service: { kind: link }\n  supersedes: { kind: link }\n',
    [`${BRAIN}/areas/ci/restart-runners.md`]:
      '---\ntype: runbook\nsummary: How to restart the runners\nservice: runner-pools.md\nupdated: 2026-11-21\n---\n# Restart runners\n\n[Release process](../../../brain-handbook/areas/engineering/release-process.md)\n',
  });
  // Write what `doctor --fix` would write.
  const ws = await loadWorkspace(root);
  for (const f of planGenerated(ws).files) await writeFiles(root, { [f.path]: f.next });
  return root;
}

describe('schema-2 baseline', () => {
  it('doctor reports the same errors and warnings', async () => {
    const ws = await loadWorkspace(await schema2Workspace());
    const findings = runChecks(ws)
      .filter((f) => f.severity === 'error' || f.severity === 'warning')
      .map((f) => ({ code: f.code, brain: f.brain, path: f.path }));
    await expect(`${JSON.stringify(findings, null, 2)}\n`).toMatchFileSnapshot('__snapshots__/schema2-baseline.json');
  });

  it('generates the same AGENTS.md and brain.yaml', async () => {
    const root = await schema2Workspace();
    const read = (p: string) => readFile(join(root, ...p.split('/')), 'utf8');
    const text = `${await read(`${BRAIN}/AGENTS.md`)}\n=====\n${await read(`${BRAIN}/brain.yaml`)}`;
    await expect(text).toMatchFileSnapshot('__snapshots__/schema2-baseline-generated.txt');
  });
});
