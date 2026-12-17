import { describe, expect, it } from 'vitest';
import { typesOf } from '../../../src/types/brain-types.js';
import { loadWorkspace } from '../../../src/workspace/load.js';
import { fullWorkspace, writeFiles } from '../../helpers/workspace.js';

const P = 'brains/brain-team-platform';

describe('typesOf', () => {
  it('returns the same object for the same model', async () => {
    const ws = await loadWorkspace(await fullWorkspace());
    const b = ws.brains[0]!;
    expect(typesOf(b)).toBe(typesOf(b));
  });

  it('loads types/*.yaml into the model, sorted', async () => {
    const root = await fullWorkspace();
    await writeFiles(root, { [`${P}/types/b.yaml`]: 'description: B\n', [`${P}/types/a.yaml`]: 'description: A\n', [`${P}/types/a.md`]: '# A\n' });
    const b = (await loadWorkspace(root)).brains.find((x) => x.id === 'brain-team-platform')!;
    expect([...b.typeFiles.keys()]).toEqual(['types/a.yaml', 'types/b.yaml']);
    expect(b.typeFiles.get('types/a.yaml')).toBe('description: A\n');
  });

  it('a brain without a readable manifest is treated as schema 1', async () => {
    const root = await fullWorkspace();
    await writeFiles(root, { [`${P}/brain.yaml`]: ':\n  - [\n', [`${P}/types/recipe.yaml`]: 'description: A recipe.\n' });
    const b = (await loadWorkspace(root)).brains.find((x) => x.id === 'brain-team-platform')!;
    const set = typesOf(b);
    expect(set.problems.map((p) => p.code)).toEqual([]);
    expect(set.types.has('recipe')).toBe(false);
  });

  it('a brain without a readable manifest gets no types-schema-too-old', async () => {
    const root = await fullWorkspace();
    await writeFiles(root, { [`${P}/brain.yaml`]: ':\n  - [\n', [`${P}/types/x.yaml`]: 'description: X.\n' });
    const b = (await loadWorkspace(root)).brains.find((x) => x.id === 'brain-team-platform')!;
    expect(typesOf(b).problems.map((p) => p.code)).not.toContain('types-schema-too-old');
  });
});
