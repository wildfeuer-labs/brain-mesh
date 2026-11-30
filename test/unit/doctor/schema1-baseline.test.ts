import { describe, expect, it } from 'vitest';
import { runChecks } from '../../../src/doctor/run.js';
import { planGenerated } from '../../../src/generate/plan.js';
import { loadWorkspace } from '../../../src/workspace/load.js';
import { fullWorkspace, writeFiles } from '../../helpers/workspace.js';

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

  it('pins the findings on a schema-1 brain with deliberate problems', async () => {
    const root = await fullWorkspace();
    const note = (type: string, extra = '') => `---\ntype: ${type}\nsummary: A test note\n${extra}updated: 2026-11-21\n---\n# Test\n`;
    await writeFiles(root, {
      'brains/brain-team-platform/notes/odd.md': note('recipe'),
      'brains/brain-team-platform/notes/jane.md': note('person', 'team: [a, b]\ncontact: [x, y]\nrole: [r]\n'),
      'brains/brain-team-platform/areas/stray.md': note('note'),
      'brains/brain-team-platform/notes/stray.txt': 'not a note\n',
    });
    const findings = runChecks(await loadWorkspace(root))
      .filter((f) => f.severity === 'error' || f.severity === 'warning')
      .map((f) => ({ code: f.code, path: f.path }))
      .sort((a, b) => `${a.code}${a.path}`.localeCompare(`${b.code}${b.path}`));
    expect(findings).toMatchInlineSnapshot(`
      [
        {
          "code": "moc-outdated",
          "path": "brains/brain-team-platform/notes/README.md",
        },
        {
          "code": "note-misplaced",
          "path": "brains/brain-team-platform/areas/stray.md",
        },
        {
          "code": "type-unknown",
          "path": "brains/brain-team-platform/notes/odd.md",
        },
      ]
    `);
  });
});
