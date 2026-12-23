import { readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { planLinkRepairs } from '../../../src/relations/repair.js';
import { isWritableBrain, loadWorkspace, type WorkspaceModel } from '../../../src/workspace/load.js';
import { fullWorkspace, removePath, writeFiles } from '../../helpers/workspace.js';

const P = 'brains/brain-team-platform';
const CI = `${P}/areas/ci`;
const HANDBOOK = 'brains/brain-handbook';
const SRC = `${CI}/new.md`;

/** A note of `type` with the given frontmatter lines. */
const note = (type: string, extra = '') => `---\ntype: ${type}\nsummary: A test note\n${extra}updated: 2026-11-21\n---\n# Test\n`;
const decision = (extra = '') => note('decision', extra);

async function setSchema(root: string, brain: string, schema: number): Promise<void> {
  const manifest = join(root, 'brains', brain, 'brain.yaml');
  await writeFile(manifest, (await readFile(manifest, 'utf8')).replace('schema: 1', `schema: ${schema}`), 'utf8');
}

/** The full workspace with `brain-team-platform` on `schema` and `files` added. */
async function workspace(files: Record<string, string>, schema = 3): Promise<string> {
  const root = await fullWorkspace();
  await setSchema(root, 'brain-team-platform', schema);
  await writeFiles(root, files);
  return root;
}

/** Adds a mount to `mesh.yaml`. */
async function addMount(root: string, id: string): Promise<void> {
  const mesh = join(root, 'mesh.yaml');
  await writeFile(mesh, `${await readFile(mesh, 'utf8')}  - id: ${id}\n    mode: contribute\n`, 'utf8');
}

const load = async (files: Record<string, string>, schema?: number) => loadWorkspace(await workspace(files, schema));
const plan = async (files: Record<string, string>, schema?: number) => planLinkRepairs(await load(files, schema));

/** The `changes` of the only plan, after checking that `next` is `current` with `after` for its frontmatter lines. */
async function changesOf(before: string, after: string, files: Record<string, string>, src = SRC) {
  const plans = await plan({ ...files, [src]: decision(before) });
  expect(plans).toHaveLength(1);
  expect(plans[0]).toMatchObject({ brain: 'brain-team-platform', path: src, current: decision(before), next: decision(after) });
  return plans[0]!.changes;
}

const MOVED = { [`${P}/notes/old.md`]: decision() };

describe('planLinkRepairs', () => {
  it('a target moved within the brain', async () => {
    expect(await plan({ ...MOVED, [SRC]: decision('supersedes: [old.md]\n') })).toStrictEqual([
      {
        brain: 'brain-team-platform',
        path: SRC,
        current: decision('supersedes: [old.md]\n'),
        next: decision('supersedes: [../../notes/old.md]\n'),
        changes: [{ field: 'supersedes', from: 'old.md', to: '../../notes/old.md' }],
      },
    ]);
  });

  it.each(['#why', '?plain=1', '?plain=1#why'])('keeps %s', async (suffix) => {
    const changes = await changesOf(`supersedes: "old.md${suffix}"\n`, `supersedes: "../../notes/old.md${suffix}"\n`, MOVED);
    expect(changes).toStrictEqual([{ field: 'supersedes', from: `old.md${suffix}`, to: `../../notes/old.md${suffix}` }]);
  });

  it('a target moved within another mounted brain, also a read mount', async () => {
    const files = { [`${HANDBOOK}/areas/engineering/old.md`]: decision() };
    await changesOf('applies_to: ../../../brain-handbook/notes/old.md\n', 'applies_to: ../../../brain-handbook/areas/engineering/old.md\n', files);
  });

  it('a file at the root of the target brain', async () => {
    await changesOf('applies_to: ../../old.md\n', 'applies_to: ../../notes/old.md\n', MOVED);
  });

  it('a target whose name differs in case', async () => {
    await changesOf('supersedes: ../../notes/Old.md\n', 'supersedes: ../../notes/old.md\n', MOVED);
  });

  it("a brain's own link field on schema 2", async () => {
    const plans = await plan(
      {
        ...MOVED,
        [`${P}/types/runbook.yaml`]: 'description: How to run a service.\nfields:\n  service: { kind: link }\n',
        [SRC]: note('runbook', 'service: old.md\n'),
      },
      2,
    );
    expect(plans.map((p) => p.next)).toEqual([note('runbook', 'service: ../../notes/old.md\n')]);
  });

  it('the same field and value written twice is one change, in every field one of its own', async () => {
    const changes = await changesOf(
      'supersedes: [old.md, "old.md", old.md#why]\npart_of: old.md\n',
      'supersedes: [../../notes/old.md, "../../notes/old.md", ../../notes/old.md#why]\npart_of: ../../notes/old.md\n',
      MOVED,
    );
    expect(changes).toStrictEqual([
      { field: 'supersedes', from: 'old.md', to: '../../notes/old.md' },
      { field: 'supersedes', from: 'old.md#why', to: '../../notes/old.md#why' },
      { field: 'part_of', from: 'old.md', to: '../../notes/old.md' },
    ]);
  });

  it('changes only the repairable one of two broken targets', async () => {
    const changes = await changesOf('supersedes: [gone.md, old.md]\n', 'supersedes: [gone.md, ../../notes/old.md]\n', MOVED);
    expect(changes).toStrictEqual([{ field: 'supersedes', from: 'old.md', to: '../../notes/old.md' }]);
  });

  it('a refused change does not lose the others in the note', async () => {
    const changes = await changesOf(
      'supersedes: >-\n  old.md\ndepends_on: old.md\npart_of: ["b.md"]\n',
      'supersedes: >-\n  old.md\ndepends_on: ../../notes/old.md\npart_of: ["../../notes/b.md"]\n',
      { ...MOVED, [`${P}/notes/b.md`]: decision() },
    );
    expect(changes.map((c) => c.field)).toEqual(['depends_on', 'part_of']);
  });

  it('a name with a space stays as it is; one that would decode to something else is encoded', async () => {
    const files = { [`${P}/notes/my note.md`]: decision(), [`${P}/notes/a%20b.md`]: decision() };
    await changesOf(
      'supersedes: [my%20note.md, a%2520b.md]\n',
      'supersedes: [../../notes/my note.md, ../../notes/a%2520b.md]\n',
      files,
    );
  });

  it('no plan for a name with #, which no written path reaches', async () => {
    expect(await plan({ [`${P}/notes/a#b.md`]: decision(), [SRC]: decision('supersedes: a%23b.md\n') })).toEqual([]);
  });

  it('a path the plain scalar cannot hold is not planned, a quoted one is', async () => {
    const files = { [`${P}/notes/a, b.md`]: decision() };
    expect(await plan({ ...files, [SRC]: decision('supersedes: [a%2C%20b.md]\n') })).toEqual([]);
    await changesOf("supersedes: ['a, b.md']\n", "supersedes: ['../../notes/a, b.md']\n", files);
  });

  it.each<[string, Record<string, string>]>([
    ['no candidate', { [SRC]: decision('supersedes: gone.md\n') }],
    ['two candidates', { ...MOVED, [`${P}/areas/people/old.md`]: decision(), [SRC]: decision('supersedes: old.md\n') }],
    ['the source note as the only candidate', { [SRC]: decision('supersedes: ../../notes/new.md\n') }],
    ['the source note as one of two candidates', { [`${P}/notes/new.md`]: decision(), [SRC]: decision('supersedes: ../people/new.md\n') }],
    ['a candidate only in inbox/', { [`${P}/inbox/old.md`]: decision(), [SRC]: decision('supersedes: old.md\n') }],
    ['a README', { [SRC]: decision('supersedes: ../gone/README.md\n') }],
    ['a target that is not .md', { ...MOVED, [SRC]: decision('supersedes: [old, old.txt, old.md/x]\n') }],
    ['an unmounted brain', { ...MOVED, [SRC]: decision('supersedes: ../../../brain-sre/notes/old.md\n') }],
    ['a target that exists', { ...MOVED, [SRC]: decision('supersedes: ../../notes/old.md\n') }],
    ['a target outside brains/', { ...MOVED, [SRC]: decision('supersedes: [../../../../old.md, /old.md, "https://example.com/old.md"]\n') }],
    ['a body link', { ...MOVED, [SRC]: `${decision()}[old](old.md)\n` }],
    ['a source in inbox/', { ...MOVED, [`${P}/inbox/new.md`]: decision('supersedes: ../areas/ci/old.md\n') }],
    ['a source in a read mount', { ...MOVED, [`${HANDBOOK}/areas/engineering/new.md`]: decision('supersedes: ../../../brain-team-platform/areas/ci/old.md\n') }],
    ['a source in an unlisted folder', {
      ...MOVED,
      'brains/brain-extra/brain.yaml': 'id: brain-extra\nname: Extra\ntype: shared\ndescription: Not in mesh.yaml.\nschema: 3\nowner: "@octo-user"\n',
      'brains/brain-extra/notes/new.md': decision('supersedes: ../../brain-team-platform/areas/ci/old.md\n'),
    }],
    ['a note that was not valid UTF-8', { ...MOVED, [SRC]: `${decision('supersedes: old.md\n')}caf\uFFFD\n` }],
  ])('no plan for %s', async (_name, files) => {
    const root = await workspace(files);
    await setSchema(root, 'brain-handbook', 3);
    expect(planLinkRepairs(await loadWorkspace(root))).toEqual([]);
  });

  it('no plan without a readable manifest or on a newer schema', async () => {
    const files = {
      ...MOVED,
      [SRC]: decision('supersedes: old.md\n'),
    };
    expect(await plan(files, 99)).toEqual([]);
    const root = await workspace(files);
    const ws = await loadWorkspace(root);
    expect(planLinkRepairs(ws)).toHaveLength(1);
    // The types are resolved by now, so only the manifest rule itself can stop the plan.
    ws.brains.find((b) => b.id === 'brain-team-platform')!.manifest = null;
    expect(planLinkRepairs(ws)).toEqual([]);
  });

  describe('a relative path that broke because the note moved to another depth', () => {
    it('is not repaired to a local note when it named another brain', async () => {
      const files = { [`${P}/notes/a.md`]: decision(), [SRC]: decision('applies_to: ../../brain-x/notes/a.md\n') };
      expect(await plan(files)).toEqual([]);
      const root = await workspace({ ...files, 'brains/brain-x/notes/a.md': decision() });
      await addMount(root, 'brain-x');
      const ws = await loadWorkspace(root);
      expect(ws.brains.map((b) => b.id)).toContain('brain-x');
      expect(planLinkRepairs(ws)).toEqual([]);
    });

    describe.each(['areas/ci/sub/new.md', 'projects/p/q/new.md'])('from the nested %s', (src) => {
      it.each([
        ['a mounted brain', '../../brain-x/notes/a.md'],
        ['a file at the root of a mounted brain', '../../brain-x/a.md'],
        ['a mounted brain, in another case', '../../Brain-X/a.md'],
        ['a brain the workspace does not know', '../../brain-y/notes/a.md'],
      ])('is not repaired to a local note when it named %s', async (_name, url) => {
        const root = await workspace({
          [`${P}/notes/a.md`]: decision(),
          [`${P}/${src}`]: decision(`applies_to: ${url}\n`),
          'brains/brain-x/notes/a.md': decision(),
        });
        await addMount(root, 'brain-x');
        expect(planLinkRepairs(await loadWorkspace(root))).toEqual([]);
      });
    });

    it('an ordinary move is still repaired, also within a project folder', async () => {
      const files = { [`${P}/notes/a.md`]: decision(), 'brains/brain-x/notes/a.md': decision() };
      await changesOf('applies_to: ../ci/a.md\n', 'applies_to: ../../notes/a.md\n', files);
      await changesOf('applies_to: ../r/b.md\n', 'applies_to: ../b.md\n', { ...files, [`${P}/projects/p/b.md`]: decision() }, `${P}/projects/p/q/new.md`);
    });

    it('is repaired when its first folder is an area of the brain', async () => {
      const files = { [`${P}/areas/other-area/README.md`]: note('area'), [`${P}/areas/other-area/a.md`]: decision() };
      await changesOf('applies_to: ../other-area/a.md\n', 'applies_to: ../areas/other-area/a.md\n', files, `${P}/notes/new.md`);
    });

    it.each([
      ['a mounted brain', 'brain-ideas', 0],
      ['a mounted brain, in another case', 'Brain-Ideas', 0],
      ['a mount that is missing', 'brain-gone', 0],
      ['only its own brain', 'brain-team-platform', 1],
    ])('an area with the id of %s', async (_name, area, plans) => {
      const root = await workspace({
        [`${P}/areas/${area}/README.md`]: note('area'),
        [`${P}/notes/a.md`]: decision(),
        [SRC]: decision(`applies_to: ../../${area}/a.md\n`),
      });
      await addMount(root, 'brain-gone');
      const ws = await loadWorkspace(root);
      expect(ws.missing).toEqual(['brain-gone']);
      expect(planLinkRepairs(ws)).toHaveLength(plans);
    });

    it.each(['daily', 'types', 'inbox', '.trash'])('is not repaired when its first folder is %s', async (folder) => {
      const files = { ...MOVED, [`${P}/areas/.trash/x.md`]: decision(), [SRC]: decision(`applies_to: ../../${folder}/old.md\n`) };
      expect(await plan(files)).toEqual([]);
    });
  });

  it('a file with the stem that could not be read makes the target ambiguous', async () => {
    const root = await workspace({ ...MOVED, [`${P}/areas/people/Old.md`]: decision(), [SRC]: decision('supersedes: old.md\n') });
    const ws = await loadWorkspace(root, {
      readText: (path) => (path.endsWith('Old.md') ? Promise.reject(new Error('EACCES')) : readFile(path, 'utf8')),
    });
    expect(ws.warnings.map((w) => w.code)).toContain('W_FILE_UNREADABLE');
    expect(planLinkRepairs(ws)).toEqual([]);
  });

  it.each([
    ['makes the target ambiguous', 'areas/people/Old.md', 0],
    ['at the old path makes the target ambiguous', 'areas/ci/old.md', 0],
    ['with another stem does not count', 'areas/people/older.md', 1],
    ['in inbox/ does not count', 'inbox/old.md', 1],
  ])('a symbolic link %s', async (_name, link, plans) => {
    const ws = await load({ ...MOVED, [SRC]: decision('supersedes: old.md\n') });
    // Set on the model: creating a symbolic link needs extra rights on Windows.
    ws.brains.find((b) => b.id === 'brain-team-platform')!.symlinks = [link];
    expect(planLinkRepairs(ws)).toHaveLength(plans);
  });

  it('no plan for a target below a linked folder, which brain-mesh does not follow', async () => {
    const root = await workspace({ [`${P}/notes/a.md`]: decision(), 'elsewhere/a.md': decision(), [SRC]: decision('supersedes: ../linked/a.md\n') });
    // A junction needs no extra rights on Windows; elsewhere the type is ignored.
    await symlink(join(root, 'elsewhere'), join(root, ...P.split('/'), 'areas', 'linked'), 'junction');
    const ws = await loadWorkspace(root);
    expect(ws.brains.find((b) => b.id === 'brain-team-platform')!.symlinks).toEqual(['areas/linked']);
    expect(planLinkRepairs(ws)).toEqual([]);
  });

  it.each([
    ['is a symbolic link', 'notes/.archive/old.md', 0],
    ['is a symbolic link in another case', 'notes/.Archive/Old.md', 0],
    ['is below a symbolic link in another case', 'Notes/.Archive', 0],
    ['only starts with the name of a symbolic link', 'notes/.arch', 1],
  ])('a missing path that %s', async (_name, link, plans) => {
    // In a dot folder, so that the link does not count as a second note with the stem.
    const ws = await load({ ...MOVED, [SRC]: decision('supersedes: ../../notes/.archive/old.md\n') });
    ws.brains.find((b) => b.id === 'brain-team-platform')!.symlinks = [link];
    expect(planLinkRepairs(ws)).toHaveLength(plans);
  });

  it.each([
    ['at the path of the missing target', 'personal', 'notes/setup.md', 0],
    ['at that path in another case', 'personal', 'notes/Setup.md', 0],
    ['at that path, in a shared brain', 'brain-ideas', 'notes/setup.md', 0],
    ['at another path', 'personal', 'projects/setup.md', 1],
  ])('a copied note: another brain has a file %s', async (_name, brain, path, plans) => {
    const files = { [`${CI}/setup.md`]: decision(), [`${P}/notes/x.md`]: decision('depends_on: [setup.md]\n') };
    expect(await plan(files)).toHaveLength(1);
    expect(await plan({ ...files, [`brains/${brain}/${path}`]: decision() })).toHaveLength(plans);
  });

  it('a brain folder that an invalid mesh.yaml leaves unloaded still counts as another brain', async () => {
    const H = 'brains/personal';
    const root = await workspace({
      [`${H}/areas/brain-x/README.md`]: note('area'),
      [`${H}/notes/a.md`]: decision(),
      [`${H}/areas/ci/x.md`]: decision('depends_on: ../../brain-x/a.md\n'),
    });
    await setSchema(root, 'personal', 3);
    await writeFile(join(root, 'mesh.yaml'), 'mounts: 1\n', 'utf8');
    const without = await loadWorkspace(root);
    expect(without.meshError).not.toBeNull();
    expect(planLinkRepairs(without)).toHaveLength(1);
    await writeFiles(root, { 'brains/brain-x/a.md': decision() });
    expect(planLinkRepairs(await loadWorkspace(root))).toEqual([]);
  });

  it('is sorted by path, and `brain` limits it to one brain', async () => {
    const root = await workspace({
      ...MOVED,
      [`${CI}/z.md`]: decision('supersedes: old.md\n'),
      [`${CI}/b.md`]: decision('supersedes: old.md\n'),
      'brains/brain-ideas/notes/c.md': decision('supersedes: ../../brain-team-platform/areas/ci/old.md\n'),
    });
    await setSchema(root, 'brain-ideas', 3);
    const ws = await loadWorkspace(root);
    expect(planLinkRepairs(ws).map((p) => p.path)).toEqual(['brains/brain-ideas/notes/c.md', `${CI}/b.md`, `${CI}/z.md`]);
    expect(planLinkRepairs(ws, 'brain-ideas').map((p) => p.brain)).toEqual(['brain-ideas']);
  });

  it('a planned note has nothing left to repair', async () => {
    const root = await workspace({ ...MOVED, [SRC]: decision('supersedes: [old.md, "old.md#why"]\n') });
    const [repair] = planLinkRepairs(await loadWorkspace(root));
    await writeFiles(root, { [repair!.path]: repair!.next });
    expect(planLinkRepairs(await loadWorkspace(root))).toEqual([]);
  });
});

describe('isWritableBrain', () => {
  const writable = (ws: WorkspaceModel) => ws.brains.filter(isWritableBrain).map((b) => b.id);

  it('leaves out read mounts and unlisted folders', async () => {
    const root = await workspace({ 'brains/brain-extra/index.md': '# Extra\n' });
    expect(writable(await loadWorkspace(root))).toEqual(['brain-ideas', 'brain-team-platform', 'personal']);
  });

  it('needs no readable manifest', async () => {
    const root = await workspace({});
    await removePath(root, `${P}/brain.yaml`);
    expect(writable(await loadWorkspace(root))).toContain('brain-team-platform');
  });
});
