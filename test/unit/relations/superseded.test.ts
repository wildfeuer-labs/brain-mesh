import { describe, expect, it } from 'vitest';
import { supersededBy } from '../../../src/relations/superseded.js';
import { loadWorkspace } from '../../../src/workspace/load.js';
import { decision, note, schemaWorkspace } from '../../helpers/workspace.js';

const P = 'brains/brain-team-platform';
const CI = `${P}/areas/ci`;

const mapOf = async (files: Record<string, string>, schema?: number, brains?: string[]) =>
  Object.fromEntries(supersededBy(await loadWorkspace(await schemaWorkspace(files, schema, brains))));

describe('supersededBy', () => {
  it('a note and its successors, sorted', async () => {
    const map = await mapOf({
      [`${CI}/old.md`]: decision(),
      [`${CI}/b.md`]: decision('supersedes: old.md\n'),
      [`${CI}/a.md`]: decision('supersedes: old.md\n'),
    });
    expect(map).toStrictEqual({ [`${CI}/old.md`]: [`${CI}/a.md`, `${CI}/b.md`] });
  });

  it('across brains', async () => {
    const map = await mapOf(
      {
        [`${CI}/old.md`]: decision(),
        'brains/brain-ideas/notes/new.md': decision('supersedes: ../../brain-team-platform/areas/ci/old.md\n'),
      },
      3,
      ['brain-ideas'],
    );
    expect(map).toStrictEqual({ [`${CI}/old.md`]: ['brains/brain-ideas/notes/new.md'] });
  });

  it('only from brains on schema 3', async () => {
    const map = await mapOf(
      {
        [`${P}/types/runbook.yaml`]: 'description: How to run a service.\nfields:\n  supersedes: { kind: link }\n',
        [`${CI}/old.md`]: decision(),
        [`${CI}/restart.md`]: note('runbook', 'supersedes: old.md\n'),
      },
      2,
    );
    expect(map).toStrictEqual({});
  });

  it("self, broken and unmounted targets and notes in inbox/ don't count", async () => {
    const map = await mapOf({
      [`${CI}/old.md`]: decision(),
      [`${CI}/new.md`]: decision('supersedes: [new.md, gone.md, ../../../brain-sre/notes/a.md]\n'),
      [`${P}/inbox/capture.md`]: decision('supersedes: ../areas/ci/old.md\n'),
    });
    expect(map).toStrictEqual({});
  });

  it('a cycle marks every note in it', async () => {
    const map = await mapOf({
      [`${CI}/a.md`]: decision('supersedes: b.md\n'),
      [`${CI}/b.md`]: decision('supersedes: a.md\n'),
    });
    expect(map).toStrictEqual({ [`${CI}/a.md`]: [`${CI}/b.md`], [`${CI}/b.md`]: [`${CI}/a.md`] });
  });
});
