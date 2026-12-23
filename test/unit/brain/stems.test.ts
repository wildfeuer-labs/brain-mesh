import { describe, expect, it } from 'vitest';
import { notesByStem } from '../../../src/brain/stems.js';
import { loadWorkspace } from '../../../src/workspace/load.js';
import { fullWorkspace, writeFiles } from '../../helpers/workspace.js';

describe('notesByStem', () => {
  it('groups paths by lowercase stem and leaves out non-notes and ignored places', async () => {
    const root = await fullWorkspace();
    const P = 'brains/brain-team-platform';
    await writeFiles(root, {
      [`${P}/areas/ci/a.md`]: '# A\n',
      [`${P}/notes/A.md`]: '# A\n',
      [`${P}/inbox/a.md`]: '# A\n',
      [`${P}/types/a.md`]: '# A\n',
    });
    const b = (await loadWorkspace(root)).brains.find((x) => x.id === 'brain-team-platform')!;
    const stems = notesByStem(b);
    expect(stems.get('a')).toEqual(['areas/ci/a.md', 'notes/A.md']);
    for (const name of ['readme', 'index', 'agents', 'claude']) expect(stems.has(name)).toBe(false);
  });
});
