import { describe, expect, it } from 'vitest';
import { ciWorkflowGenerator, ciWorkflowText } from '../../../src/generate/ci-workflow.js';
import { planGenerated } from '../../../src/generate/plan.js';
import { loadWorkspace, type BrainModel, type WorkspaceModel } from '../../../src/workspace/load.js';
import { fullWorkspace } from '../../helpers/workspace.js';

const brain = (ws: WorkspaceModel, id: string): BrainModel => ws.brains.find((b) => b.id === id)!;
const plan = (ws: WorkspaceModel, b: BrainModel, schema = b.manifest!.schema) => ciWorkflowGenerator(ws, b, { ...b.manifest!, schema });

describe('ciWorkflowGenerator', () => {
  it('plans the workflow for a shared schema-2 brain', async () => {
    const ws = await loadWorkspace(await fullWorkspace());
    const b = brain(ws, 'brain-team-platform');
    const { files } = plan(ws, { ...b, workflowText: null }, 2);
    expect(files.map((f) => [f.code, f.path, f.current, f.next])).toEqual([['ci-workflow-outdated', 'brains/brain-team-platform/.github/workflows/brain-mesh.yml', null, ciWorkflowText()]]);
  });

  it('plans nothing for a schema-1 or a personal brain', async () => {
    const ws = await loadWorkspace(await fullWorkspace());
    expect(plan(ws, brain(ws, 'brain-team-platform'), 1).files).toEqual([]);
    expect(plan(ws, brain(ws, 'personal'), 2).files).toEqual([]);
  });

  it('a CRLF workflow is up to date', async () => {
    const ws = await loadWorkspace(await fullWorkspace());
    const crlf = ciWorkflowText().replace(/\n/g, '\r\n');
    const [f] = plan(ws, { ...brain(ws, 'brain-team-platform'), workflowText: crlf }, 2).files;
    expect(f!.next).toBe(f!.current);
  });

  it('a hand-edited workflow is out of date', async () => {
    const ws = await loadWorkspace(await fullWorkspace());
    const edited = ciWorkflowText() + '      - run: echo hi\n';
    const [f] = plan(ws, { ...brain(ws, 'brain-team-platform'), workflowText: edited }, 2).files;
    expect(f!.next).not.toBe(f!.current);
  });

  it('is never planned through a linked parent folder', async () => {
    const ws = await loadWorkspace(await fullWorkspace());
    const path = 'brains/brain-team-platform/.github/workflows/brain-mesh.yml';
    for (const link of ['.github', '.github/workflows', '.GitHub']) {
      const b = brain(ws, 'brain-team-platform');
      const linked: BrainModel = { ...b, manifest: { ...b.manifest!, schema: 2 }, workflowText: null, symlinks: [link] };
      const r = planGenerated({ ...ws, brains: ws.brains.map((x) => (x === b ? linked : x)) }, 'brain-team-platform');
      expect(r.files.map((f) => f.path), link).not.toContain(path);
      expect(r.problems, link).toContainEqual(expect.objectContaining({ code: 'generated-path-taken', path, message: `${link} is a symbolic link; brain-mesh does not write through links` }));
    }
  });

  it('the template runs doctor --ci and names no version but latest', () => {
    expect(ciWorkflowText()).toContain('doctor --ci');
    expect(ciWorkflowText()).toMatch(/brain-mesh-ai-workspace@latest\n/);
    expect(ciWorkflowText()).not.toMatch(/(?<!\$)\{\{/);
  });
});
