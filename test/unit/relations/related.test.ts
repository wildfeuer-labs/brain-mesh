import { readFile } from 'node:fs/promises';
import { sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { knownRelations, relatedNotes, type RelatedEntry } from '../../../src/relations/related.js';
import { loadWorkspace } from '../../../src/workspace/load.js';
import { decision, note, schemaWorkspace, writeFiles } from '../../helpers/workspace.js';

const P = 'brains/brain-team-platform';
const CI = `${P}/areas/ci`;
const HANDBOOK = 'brains/brain-handbook/areas/engineering';

const load = async (files: Record<string, string>, schema?: number, brains?: string[]) => loadWorkspace(await schemaWorkspace(files, schema, brains));

/** An entry for a note made with `decision()`; `over` for any other. */
const entry = (hop: number, rel: string, direction: 'out' | 'in', via: string, path: string, over: Partial<RelatedEntry> = {}): RelatedEntry => ({
  hop,
  rel,
  direction,
  via,
  path,
  brain: path.split('/')[1]!,
  title: 'Test',
  type: 'decision',
  summary: 'A test note',
  unmounted: false,
  ...over,
});
const NOT_LOADED = { title: null, type: null, summary: null };
const UNMOUNTED = { ...NOT_LOADED, unmounted: true };

/** A decision with body links to `targets`. */
const linking = (...targets: string[]) => `${decision()}\n${targets.map((t) => `[x](${t})`).join('\n')}\n`;

describe('relatedNotes', () => {
  const NEW = `${CI}/new.md`;
  const MID = `${HANDBOOK}/mid.md`;
  const OLD = 'brains/brain-sre/notes/old.md';
  const chain = () =>
    load(
      {
        [NEW]: decision('supersedes: ../../../brain-handbook/areas/engineering/mid.md\n'),
        [MID]: decision('supersedes: ../../../brain-sre/notes/old.md\n'),
      },
      3,
      ['brain-team-platform', 'brain-handbook'],
    );

  it('a supersedes chain across two brains', async () => {
    const ws = await chain();
    const data = {
      path: NEW,
      brain: 'brain-team-platform',
      title: 'Test',
      type: 'decision',
      summary: 'A test note',
      rel: 'supersedes',
      depth: 2,
      brains: ['personal', 'brain-team-platform', 'brain-handbook', 'brain-ideas'],
      related: [entry(1, 'supersedes', 'out', NEW, MID), entry(2, 'supersedes', 'out', MID, OLD, UNMOUNTED)],
      more: [],
    };
    expect(relatedNotes(ws, NEW, { rel: 'supersedes', depth: 2 })).toStrictEqual({ data, warnings: [] });
    expect(relatedNotes(ws, NEW, { rel: 'supersedes', depth: 3 }).data).toStrictEqual({ ...data, depth: 3 });
  });

  it('from the oldest note, the chain is read backwards', async () => {
    const ws = await load(
      {
        [NEW]: decision('supersedes: ../../../brain-handbook/areas/engineering/mid.md\n'),
        [MID]: decision('supersedes: oldest.md\n'),
        [`${HANDBOOK}/oldest.md`]: decision(),
      },
      3,
      ['brain-team-platform', 'brain-handbook'],
    );
    expect(relatedNotes(ws, `${HANDBOOK}/oldest.md`, { rel: 'supersedes', depth: 2 }).data.related).toStrictEqual([
      entry(1, 'supersedes', 'in', `${HANDBOOK}/oldest.md`, MID),
      entry(2, 'supersedes', 'in', MID, NEW),
    ]);
  });

  describe('more', () => {
    const at = (name: string) => `${CI}/${name}.md`;
    /** `n1` supersedes `n2`, and so on up to `n<length>`. */
    const line = (length: number) =>
      Object.fromEntries(Array.from({ length }, (_, i) => [at(`n${i + 1}`), decision(i + 1 < length ? `supersedes: n${i + 2}.md\n` : '')]));

    it('names the note where a chain goes on after the last hop', async () => {
      const ws = await load(line(5));
      const down = relatedNotes(ws, at('n1'), { rel: 'supersedes', depth: 3 }).data;
      expect(down.related.map((e) => e.path)).toStrictEqual([at('n2'), at('n3'), at('n4')]);
      expect(down.more).toStrictEqual([at('n4')]);
      const up = relatedNotes(ws, at('n5'), { rel: 'supersedes', depth: 3 }).data;
      expect(up.related.map((e) => e.path)).toStrictEqual([at('n4'), at('n3'), at('n2')]);
      expect(up.more).toStrictEqual([at('n2')]);
    });

    it('is empty when the chain ends at the last hop', async () => {
      expect(relatedNotes(await load(line(4)), at('n1'), { rel: 'supersedes', depth: 3 }).data.more).toStrictEqual([]);
    });

    it('is empty for a cycle walked completely', async () => {
      const ws = await load({ [at('a')]: decision('depends_on: b.md\n'), [at('b')]: decision('depends_on: c.md\n'), [at('c')]: decision('depends_on: a.md\n') });
      expect(relatedNotes(ws, at('a'), { depth: 2 }).data.more).toStrictEqual([]);
      // After one hop the edge between b and c is still open, from both.
      expect(relatedNotes(ws, at('a')).data.more).toStrictEqual([at('b'), at('c')]);
    });

    it('never holds an unmounted end, but a note that leads to one', async () => {
      const ws = await chain();
      expect(relatedNotes(ws, MID).data.more).toStrictEqual([]);
      expect(relatedNotes(ws, NEW).data.more).toStrictEqual([MID]);
    });

    it('follows the filters of the entries, and is sorted', async () => {
      const ws = await load({
        [at('x')]: decision('depends_on: [c.md, b.md, d.md]\n'),
        [at('b')]: decision('depends_on: far.md\n'),
        [at('c')]: decision('depends_on: ../../../brain-handbook/index.md\n'),
        // Nothing to list: a self edge, a broken link and a folder.
        [at('d')]: decision('depends_on: [d.md, gone.md, images]\nsupersedes: far.md\n'),
        [at('far')]: decision(),
      });
      expect(relatedNotes(ws, at('x')).data.more).toStrictEqual([at('b'), at('c'), at('d')]);
      expect(relatedNotes(ws, at('x'), { rel: 'depends_on' }).data.more).toStrictEqual([at('b'), at('c')]);
      expect(relatedNotes(ws, at('x'), { rel: 'depends_on', brains: ['brain-team-platform'] }).data.more).toStrictEqual([at('b')]);
    });
  });

  it('the default is one hop, both directions and body links', async () => {
    const at = (name: string) => `${CI}/${name}.md`;
    const ws = await load({
      [at('x')]: `${decision('supersedes: a.md\n')}\n[d](d.md)\n`,
      [at('a')]: decision('depends_on: far.md\n'),
      [at('b')]: linking('x.md'),
      [at('c')]: decision('depends_on: x.md\n'),
      [at('d')]: decision(),
      [at('far')]: decision(),
    });
    const { data } = relatedNotes(ws, at('x'));
    expect(data.depth).toBe(1);
    expect(data.rel).toBeNull();
    expect(data.related).toStrictEqual([
      entry(1, 'link', 'out', at('x'), at('d')),
      entry(1, 'supersedes', 'out', at('x'), at('a')),
      entry(1, 'depends_on', 'in', at('x'), at('c')),
      entry(1, 'link', 'in', at('x'), at('b')),
    ]);
  });

  it('a cycle ends, with every edge once', async () => {
    const [a, b, c] = [`${CI}/a.md`, `${CI}/b.md`, `${CI}/c.md`];
    const ws = await load({ [a]: decision('depends_on: b.md\n'), [b]: decision('depends_on: c.md\n'), [c]: decision('depends_on: a.md\n') });
    expect(relatedNotes(ws, a, { depth: 3 }).data.related).toStrictEqual([
      entry(1, 'depends_on', 'out', a, b),
      entry(1, 'depends_on', 'in', a, c),
      entry(2, 'depends_on', 'out', b, c),
    ]);
  });

  it('a diamond ends, with every edge once', async () => {
    const [a, b, c, d] = [`${CI}/a.md`, `${CI}/b.md`, `${CI}/c.md`, `${CI}/d.md`];
    const ws = await load({ [a]: decision('depends_on: [b.md, c.md]\n'), [b]: decision('depends_on: d.md\n'), [c]: decision('depends_on: d.md\n'), [d]: decision() });
    expect(relatedNotes(ws, a, { depth: 3 }).data.related).toStrictEqual([
      entry(1, 'depends_on', 'out', a, b),
      entry(1, 'depends_on', 'out', a, c),
      entry(2, 'depends_on', 'out', b, d),
      entry(2, 'depends_on', 'out', c, d),
    ]);
  });

  it('a self relation, a broken link, a link to a folder and shared → personal are left out', async () => {
    const x = `${CI}/x.md`;
    const personal = '../../../personal/notes/reading-list.md';
    const body = ['x.md#why', 'gone.md', 'images', 'folder.md', 'images/cache-diagram.png', personal];
    const ws = await load({
      [`${P}/types/runbook.yaml`]: 'description: How to run a service.\nfields:\n  service: { kind: link }\n',
      // Relations take any of these as written; a folder can be named like a note.
      [x]: `${decision(`supersedes: [x.md, gone.md, folder.md, ${personal}]\ndepends_on: [../../../brain-sre/notes/, images/cache-diagram.png]\n`)}\n${body.map((t) => `[x](${t})`).join('\n')}\n`,
      [`${CI}/y.md`]: note('runbook', 'service: images\n'),
      [`${CI}/folder.md/inner.txt`]: 'x\n',
    });
    expect(relatedNotes(ws, x, { depth: 3 }).data.related).toStrictEqual([]);
    expect(relatedNotes(ws, `${CI}/y.md`).data.related).toStrictEqual([]);
  });

  it('an unmounted target is not walked from', async () => {
    const x = `${CI}/x.md`;
    const old = '../../../brain-sre/notes/old.md';
    const ws = await load({ [x]: linking(old), [`${CI}/y.md`]: linking(old) });
    expect(relatedNotes(ws, x, { depth: 3 }).data.related).toStrictEqual([entry(1, 'link', 'out', x, OLD, UNMOUNTED)]);
  });

  it('an edge between two notes of the same hop goes via the first path', async () => {
    const [x, b, c] = [`${CI}/x.md`, `${CI}/b.md`, `${CI}/c.md`];
    // `c` is met first, over the outgoing edge.
    const ws = await load({ [x]: decision('depends_on: c.md\n'), [b]: decision('depends_on: x.md\n'), [c]: decision('depends_on: b.md\n') });
    expect(relatedNotes(ws, x, { depth: 2 }).data.related).toStrictEqual([
      entry(1, 'depends_on', 'out', x, c),
      entry(1, 'depends_on', 'in', x, b),
      entry(2, 'depends_on', 'in', b, c),
    ]);
  });

  it('a generated list is no backlink', async () => {
    const root = await schemaWorkspace({});
    const pools = `${CI}/runner-pools.md`;
    const strategy = entry(1, 'link', 'in', pools, `${CI}/runner-cache-strategy.md`, {
      title: 'Layer caching beats artifact caching for our runners',
      type: 'note',
      summary: 'How we cache node_modules on CI runners',
    });
    expect(relatedNotes(await loadWorkspace(root), pools).data.related).toStrictEqual([strategy]);

    const readme = `${CI}/README.md`;
    await writeFiles(root, { [readme]: `${await readFile(`${root}${sep}${readme}`, 'utf8')}\nSee [pools](runner-pools.md).\n` });
    expect(relatedNotes(await loadWorkspace(root), pools).data.related).toStrictEqual([
      entry(1, 'link', 'in', pools, readme, { title: 'CI', type: 'area', summary: 'CI runners, caches and pipelines' }),
      strategy,
    ]);
  });

  it('brains limits the entries and the walk', async () => {
    const ws = await load(
      {
        [NEW]: decision('supersedes: ../../../brain-handbook/areas/engineering/mid.md\n'),
        [MID]: decision('supersedes: ../../../brain-team-platform/areas/ci/behind.md\n'),
        [`${CI}/behind.md`]: decision(),
      },
      3,
      ['brain-team-platform', 'brain-handbook'],
    );
    const only = relatedNotes(ws, NEW, { depth: 3, brains: ['brain-team-platform'] });
    expect(only.data.brains).toStrictEqual(['brain-team-platform']);
    expect(only.data.related).toStrictEqual([]);
    expect(only.warnings).toStrictEqual([]);
    // The start note may be in a brain that isn't listed.
    const outside = relatedNotes(ws, MID, { depth: 3, brains: ['brain-team-platform'] });
    expect(outside.data.brains).toStrictEqual(['brain-team-platform']);
    expect(outside.data.related).toStrictEqual([entry(1, 'supersedes', 'out', MID, `${CI}/behind.md`), entry(1, 'supersedes', 'in', MID, NEW)]);
    expect(() => relatedNotes(ws, NEW, { brains: ['nope'] })).toThrowError(expect.objectContaining({ code: 'E_UNKNOWN_BRAIN' }) as Error);
  });

  it('brains keeps the unmounted entries of a mount that is not cloned', async () => {
    const root = await schemaWorkspace({ [NEW]: decision('supersedes: ../../../brain-sre/notes/old.md\ndepends_on: ../../../brain-handbook/index.md\n') });
    const mesh = await readFile(`${root}${sep}mesh.yaml`, 'utf8');
    await writeFiles(root, { 'mesh.yaml': `${mesh.trimEnd()}\n  - id: brain-sre\n    mode: read\n` });
    const { data, warnings } = relatedNotes(await loadWorkspace(root), NEW, { brains: ['brain-sre'] });
    expect(data.brains).toStrictEqual([]);
    expect(data.related).toStrictEqual([entry(1, 'supersedes', 'out', NEW, OLD, UNMOUNTED)]);
    expect(warnings).toStrictEqual([{ code: 'W_BRAIN_MISSING', message: 'brain brain-sre is not cloned in this workspace; skipped' }]);
  });

  it.each([
    [1, []],
    [2, ['service']],
  ])('schema %i: body links are listed, and from schema 2 a link field of a custom type', async (schema, fields) => {
    const restart = `${CI}/restart.md`;
    const ws = await load(
      {
        [`${P}/types/runbook.yaml`]: 'description: How to run a service.\nfields:\n  service: { kind: link }\n',
        [restart]: `${note('runbook', 'service: a.md\n')}\n[b](b.md)\n`,
        [`${CI}/a.md`]: decision(),
        [`${CI}/b.md`]: decision(),
      },
      schema,
    );
    expect(relatedNotes(ws, restart).data.related).toStrictEqual([
      entry(1, 'link', 'out', restart, `${CI}/b.md`),
      // Schema 1 has no type definitions, so `types/` is ignored there.
      ...fields.map((rel) => entry(1, rel, 'out', restart, `${CI}/a.md`)),
    ]);
  });

  it('a target that could not be read is listed without title and summary', async () => {
    const x = `${CI}/x.md`;
    const root = await schemaWorkspace({ [x]: linking('locked.md'), [`${CI}/locked.md`]: decision(), [`${CI}/y.md`]: linking('locked.md') });
    const ws = await loadWorkspace(root, {
      readText: (path) => (path.endsWith('locked.md') ? Promise.reject(new Error('EACCES')) : readFile(path, 'utf8')),
    });
    // It is walked from: other notes still point at it.
    expect(relatedNotes(ws, x, { depth: 2 }).data.related).toStrictEqual([
      entry(1, 'link', 'out', x, `${CI}/locked.md`, NOT_LOADED),
      entry(2, 'link', 'in', `${CI}/locked.md`, `${CI}/y.md`),
    ]);
  });

  it('a target in a brain that is not loaded, with mesh.yaml invalid', async () => {
    const x = 'brains/personal/notes/x.md';
    const target = '../../brain-team-platform/areas/ci/runner-pools.md';
    const root = await schemaWorkspace({
      [x]: linking(target, '../../brain-team-platform/areas/ci/images', '../../brain-team-platform/areas/ci/folder.md'),
      [`${CI}/folder.md/inner.txt`]: 'x\n',
      'mesh.yaml': 'version: [\n',
    });
    const ws = await loadWorkspace(root);
    expect(ws.brains.map((b) => b.id)).toStrictEqual(['personal']);
    expect(relatedNotes(ws, x).data.related).toStrictEqual([entry(1, 'link', 'out', x, `${CI}/runner-pools.md`, NOT_LOADED)]);
  });
});

describe('knownRelations', () => {
  it('holds link, the core relations and a custom link field, sorted', async () => {
    const ws = await load({ [`${P}/types/runbook.yaml`]: 'description: How to run a service.\nfields:\n  service: { kind: link }\n  tier: { kind: string }\n' }, 2);
    expect(knownRelations(ws)).toStrictEqual(['applies_to', 'depends_on', 'link', 'part_of', 'service', 'supersedes']);
  });
});
