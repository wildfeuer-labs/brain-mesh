import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { relatedNotes } from '../../../src/relations/related.js';
import { loadWorkspace } from '../../../src/workspace/load.js';
import { decision, fullWorkspace, note, removePath, schemaWorkspace, writeFiles } from '../../helpers/workspace.js';

const T = 'brain-team-platform';
const P = `brains/${T}`;
const CI = `${P}/areas/ci`;
const X = `${CI}/x.md`;
/** A note of the fixture without relations. */
const START = `${CI}/runner-pools.md`;

const warningsOf = async (root: string, o: Parameters<typeof relatedNotes>[2] = {}, start = START) => relatedNotes(await loadWorkspace(root), start, o).warnings;
const unread = (first: string, n = '1 note', brain = T) => [
  {
    code: 'W_RELATIONS_UNREAD',
    message: `brain ${brain}: relations of ${n} were not read (first: ${first}); the answer may be incomplete, run brain-mesh doctor ${brain}`,
  },
];
const upgrade = (schema: number, first: string, command: string, brain = T) => [
  {
    code: 'W_RELATIONS_UNREAD',
    message: `brain ${brain}: relations of 1 note were not read (first: ${first}), because the brain is on schema ${schema} and relations need schema 3; the answer may be incomplete, ${command}`,
  },
];

describe('W_RELATIONS_UNREAD', () => {
  it('a clean workspace gives none', async () => {
    expect(await warningsOf(await schemaWorkspace({ [X]: decision('supersedes: runner-pools.md\n') }))).toStrictEqual([]);
    expect(await warningsOf(await fullWorkspace())).toStrictEqual([]);
  });

  it('an invalid brain.yaml', async () => {
    const root = await schemaWorkspace({ [X]: decision('supersedes: runner-pools.md\n') });
    const manifest = `${P}/brain.yaml`;
    await writeFiles(root, { [manifest]: (await readFile(join(root, manifest), 'utf8')).replace('type: shared', 'type: other') });
    const reason = (await loadWorkspace(root)).brains.find((b) => b.id === T)!.manifestError;
    expect(reason).toMatch(/^type: /);
    const expected = [
      {
        code: 'W_RELATIONS_UNREAD',
        message: `brain ${T}: brain.yaml is invalid: ${reason}, so its relations were not read; the answer may be incomplete, run brain-mesh doctor ${T}`,
      },
    ];
    expect(await warningsOf(root)).toStrictEqual(expected);
    expect(await warningsOf(root, { rel: 'supersedes' })).toStrictEqual(expected);
    expect(await warningsOf(root, { rel: 'link' })).toStrictEqual([]);
  });

  it('a missing brain.yaml', async () => {
    const root = await fullWorkspace();
    await removePath(root, `${P}/brain.yaml`);
    expect(await warningsOf(root)).toStrictEqual([
      {
        code: 'W_RELATIONS_UNREAD',
        message: `brain ${T}: brain.yaml is missing, so its relations were not read; the answer may be incomplete, run brain-mesh doctor ${T}`,
      },
    ]);
  });

  it.each([
    ['a type that does not exist', note('decison', 'supersedes: runner-pools.md\n')],
    ['no type', '---\nsummary: A test note\nsupersedes: runner-pools.md\n---\n# Test\n'],
    ['frontmatter that cannot be parsed', '---\ntype: decision\nsummary: a: b\nsupersedes: runner-pools.md\n---\n# Test\n'],
    ['frontmatter that cannot be parsed, with CRLF', '---\r\ntype: decision\r\nsummary: a: b\r\nsupersedes: runner-pools.md\r\n---\r\n# Test\r\n'],
    ['frontmatter that is not closed', '---\ntype: decision\nsupersedes: runner-pools.md\n'],
    ['a missing target', decision('supersedes: gone.md\n')],
    ['a target in the wrong case', decision('supersedes: Runner-Pools.md\n')],
    ['a brain folder in the wrong case', decision('supersedes: ../../../Brain-Handbook/index.md\n')],
    ['an unquoted wikilink', decision('supersedes: [[runner-pools]]\n')],
    ['an unquoted wikilink in a list', decision('supersedes:\n  - runner-pools.md\n  - [[old]]\n')],
    ['a number', decision('supersedes: 42\n')],
    ['an external URL', decision('supersedes: https://example.com/old.md\n')],
    ['a path outside brains/', decision('supersedes: ../../../../docs/old.md\n')],
    ['a path outside the workspace', decision('supersedes: /old.md\n')],
    ['an anchor', decision('supersedes: "#why"\n')],
    ['a target without .md in a brain that is not mounted', decision('supersedes: ../../../brain-sre/notes/old\n')],
    ['a folder and a file that is no note', decision('supersedes: [images, ../../brain.yaml]\n')],
    ['a link to the personal brain', decision('supersedes: ../../../personal/notes/reading-list.md\n')],
  ])('%s', async (_name, text) => {
    const root = await schemaWorkspace({ [X]: text });
    expect(await warningsOf(root)).toStrictEqual(unread(X));
    expect(await warningsOf(root, { rel: 'supersedes' })).toStrictEqual(unread(X));
    // Another relation than the one asked for is no reason to warn.
    expect(await warningsOf(root, { rel: 'depends_on' })).toStrictEqual([]);
    expect(await warningsOf(root, { rel: 'link' })).toStrictEqual([]);
  });

  it('a type whose definition is broken', async () => {
    const root = await schemaWorkspace({ [`${P}/types/runbook.yaml`]: 'fields: [\n', [X]: note('runbook', 'depends_on: [runner-pools.md]\n') });
    expect(await warningsOf(root)).toStrictEqual(unread(X));
  });

  it('a relation on a map', async () => {
    const map = `${P}/maps/x.md`;
    const root = await schemaWorkspace({ [map]: note('map', 'supersedes: ../areas/ci/runner-pools.md\n') });
    expect(await warningsOf(root)).toStrictEqual(unread(map));
  });

  it('a missing target of a custom link field', async () => {
    const root = await schemaWorkspace({
      [`${P}/types/runbook.yaml`]: 'description: How to run a service.\nfields:\n  service: { kind: link }\n',
      [X]: note('runbook', 'service: gone.md\n'),
    });
    expect(await warningsOf(root)).toStrictEqual(unread(X));
    expect(await warningsOf(root, { rel: 'service' })).toStrictEqual(unread(X));
    expect(await warningsOf(root, { rel: 'supersedes' })).toStrictEqual([]);
  });

  it('a list in a custom link field, which takes one path', async () => {
    const root = await schemaWorkspace({
      [`${P}/types/runbook.yaml`]: 'description: How to run a service.\nfields:\n  service: { kind: link }\n',
      [X]: note('runbook', 'service: [runner-pools.md]\n'),
    });
    expect(await warningsOf(root)).toStrictEqual(unread(X));
  });

  it.each([
    ['a note', 'service: runner-pools.md\n'],
    ['a folder', 'service: images\n'],
    ['a file that is no note', 'service: ../../brain.yaml\n'],
    ['an external URL', 'service: https://example.com/service\n'],
    ['an anchor', 'service: "#why"\n'],
  ])('none for a custom link field with %s, on schema 2 and 3', async (_name, field) => {
    for (const schema of [2, 3]) {
      const root = await schemaWorkspace(
        { [`${P}/types/runbook.yaml`]: 'description: How to run a service.\nfields:\n  service: { kind: link }\n', [X]: note('runbook', field) },
        schema,
      );
      expect(await warningsOf(root), `schema ${schema}`).toStrictEqual([]);
    }
  });

  it('none for a schema 2 type that uses the name of a core relation for another kind of field', async () => {
    const root = await schemaWorkspace(
      {
        [`${P}/types/runbook.yaml`]: 'description: How to run a service.\nfields:\n  supersedes: { kind: string }\n  applies_to: { kind: enum, values: [linux, windows] }\n',
        [X]: note('runbook', 'supersedes: the old wiki page\n'),
        [`${CI}/y.md`]: note('runbook', 'applies_to: linux\n'),
      },
      2,
    );
    expect(await warningsOf(root)).toStrictEqual([]);
  });

  it('counts each note once and names the first path', async () => {
    const root = await schemaWorkspace({
      [`${CI}/b.md`]: decision('supersedes: [gone.md, gone-too.md]\ndepends_on: gone.md\n'),
      [`${CI}/a.md`]: note('nope', 'supersedes: gone.md\n'),
    });
    expect(await warningsOf(root)).toStrictEqual(unread(`${CI}/a.md`, '2 notes'));
  });

  it.each([1, 2])('schema %i names the upgrade of a shared brain', async (schema) => {
    const root = await schemaWorkspace({ [X]: decision('supersedes: runner-pools.md\n') }, schema);
    expect(await warningsOf(root)).toStrictEqual(upgrade(schema, X, `run brain-mesh brain upgrade ${T}`));
  });

  it('a custom type on schema 2 gets the relations with schema 3 too', async () => {
    const root = await schemaWorkspace({ [`${P}/types/runbook.yaml`]: 'description: How to run a service.\n', [X]: note('runbook', 'supersedes: gone.md\n') }, 2);
    expect(await warningsOf(root)).toStrictEqual(upgrade(2, X, `run brain-mesh brain upgrade ${T}`));
  });

  it('schema 1 in the personal brain and in a brain you only read', async () => {
    const mine = 'brains/personal/notes/x.md';
    const theirs = 'brains/brain-handbook/areas/engineering/x.md';
    const root = await fullWorkspace();
    await writeFiles(root, { [mine]: decision('supersedes: gone.md\n'), [theirs]: decision('supersedes: gone.md\n') });
    expect(await warningsOf(root)).toStrictEqual([
      ...upgrade(1, mine, 'run brain-mesh upgrade', 'personal'),
      ...upgrade(1, theirs, 'ask its owner to run brain-mesh brain upgrade brain-handbook', 'brain-handbook'),
    ]);
  });

  it('an old schema in a brain that is not in mesh.yaml: doctor', async () => {
    const x = 'brains/brain-loose/notes/x.md';
    const root = await fullWorkspace();
    const manifest = (await readFile(join(root, `${P}/brain.yaml`), 'utf8')).replace(`id: ${T}`, 'id: brain-loose');
    await writeFiles(root, { 'brains/brain-loose/brain.yaml': manifest, [x]: decision('supersedes: old.md\n') });
    expect(await warningsOf(root)).toStrictEqual([
      {
        code: 'W_RELATIONS_UNREAD',
        message: `brain brain-loose: relations of 1 note were not read (first: ${x}), because the brain is on schema 1 and relations need schema 3; the answer may be incomplete, run brain-mesh doctor brain-loose`,
      },
    ]);
  });

  it('an old schema is not the only cause: doctor', async () => {
    const root = await schemaWorkspace({ [X]: decision('supersedes: runner-pools.md\n'), [`${P}/maps/x.md`]: note('map', 'supersedes: x.md\n') }, 2);
    expect(await warningsOf(root)).toStrictEqual(unread(X, '2 notes'));
  });

  it.each([
    ['broken frontmatter without a relation', { [X]: '---\ntype: decision\nsummary: a: b\n---\nsupersedes: in the text\n' }],
    ['a relation in the inbox', { 'brains/personal/inbox/x.md': '---\ntype: nope\nsupersedes: gone.md\n---\n' }],
    ['empty relations', { [X]: note('map', 'supersedes:\ndepends_on: []\napplies_to: ""\n') }],
    ['empty relations of a type that has them', { [X]: decision('supersedes:\ndepends_on: []\napplies_to: ""\npart_of: [""]\n') }],
    ['a relation to the note itself', { [X]: decision('supersedes: x.md\n') }],
    ['a target in a brain that is not mounted', { [X]: decision('supersedes: ../../../brain-sre/notes/old.md\n') }],
  ])('none for %s', async (_name, files: Record<string, string>) => {
    expect(await warningsOf(await schemaWorkspace(files))).toStrictEqual([]);
  });

  it('only the brains of the walk are checked: --brain and the brain of the start note', async () => {
    const root = await schemaWorkspace({ [X]: decision('supersedes: gone.md\n') });
    expect(await warningsOf(root, { brains: ['personal'] }, 'brains/personal/notes/reading-list.md')).toStrictEqual([]);
    expect(await warningsOf(root, { brains: [T] }, 'brains/personal/notes/reading-list.md')).toStrictEqual(unread(X));
    expect(await warningsOf(root, { brains: ['personal'] })).toStrictEqual(unread(X));
  });
});
