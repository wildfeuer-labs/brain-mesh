import { describe, expect, it } from 'vitest';
import { relationGraph, type RelationEdge } from '../../../src/relations/graph.js';
import { loadWorkspace } from '../../../src/workspace/load.js';
import { decision, note, schemaWorkspace as workspace } from '../../helpers/workspace.js';

const P = 'brains/brain-team-platform';
const CI = `${P}/areas/ci`;

const graphOf = async (files: Record<string, string>, schema?: number) => relationGraph(await loadWorkspace(await workspace(files, schema)));

/** An edge within `brain-team-platform`, between files of `areas/ci`. */
const edge = (from: string, rel: string, to: string): RelationEdge => ({
  from: `${CI}/${from}`,
  to: `${CI}/${to}`,
  rel,
  fromBrain: 'brain-team-platform',
  toBrain: 'brain-team-platform',
  mounted: true,
});

const OLD = { [`${CI}/old-a.md`]: decision(), [`${CI}/old-b.md`]: decision() };

describe('relationGraph', () => {
  it('outgoing edges are sorted by rel, then target', async () => {
    const graph = await graphOf({
      ...OLD,
      [`${CI}/new.md`]: decision('supersedes: [old-b.md, old-a.md]\napplies_to: runner-pools.md\n'),
    });
    const expected = [edge('new.md', 'applies_to', 'runner-pools.md'), edge('new.md', 'supersedes', 'old-a.md'), edge('new.md', 'supersedes', 'old-b.md')];
    expect(graph.outgoing(`${CI}/new.md`)).toStrictEqual(expected);
    expect(graph.edges).toStrictEqual(expected);
  });

  it('incoming lists the backlinks', async () => {
    const graph = await graphOf({ ...OLD, [`${CI}/new.md`]: decision('supersedes: old-a.md\n') });
    expect(graph.incoming(`${CI}/old-a.md`)).toStrictEqual([edge('new.md', 'supersedes', 'old-a.md')]);
    expect(graph.incoming(`${CI}/nope.md`)).toStrictEqual([]);
    expect(graph.outgoing(`${CI}/nope.md`)).toStrictEqual([]);
  });

  it('edges are sorted by from, then rel, and so are the backlinks', async () => {
    const graph = await graphOf({
      ...OLD,
      [`${CI}/z.md`]: decision('depends_on: old-a.md\n'),
      [`${CI}/b.md`]: decision('supersedes: old-a.md\npart_of: old-a.md\n'),
    });
    const expected = [edge('b.md', 'part_of', 'old-a.md'), edge('b.md', 'supersedes', 'old-a.md'), edge('z.md', 'depends_on', 'old-a.md')];
    expect(graph.edges).toStrictEqual(expected);
    expect(graph.incoming(`${CI}/old-a.md`)).toStrictEqual(expected);
  });

  it('a target written twice is one edge', async () => {
    const graph = await graphOf({ ...OLD, [`${CI}/new.md`]: decision('supersedes: [old-a.md, "old-a.md#why", ./old-a.md]\n') });
    expect(graph.edges).toStrictEqual([edge('new.md', 'supersedes', 'old-a.md')]);
    expect(graph.incoming(`${CI}/old-a.md`)).toHaveLength(1);
  });

  it('a cross-brain target', async () => {
    const graph = await graphOf({
      [`${CI}/new.md`]: decision('applies_to: ../../../brain-handbook/index.md\ndepends_on: ../../../brain-sre/notes/a.md\n'),
    });
    expect(graph.edges).toStrictEqual([
      { from: `${CI}/new.md`, to: 'brains/brain-handbook/index.md', rel: 'applies_to', fromBrain: 'brain-team-platform', toBrain: 'brain-handbook', mounted: true },
      { from: `${CI}/new.md`, to: 'brains/brain-sre/notes/a.md', rel: 'depends_on', fromBrain: 'brain-team-platform', toBrain: 'brain-sre', mounted: false },
    ]);
  });

  it('broken and shared → personal targets are no edges', async () => {
    const graph = await graphOf({
      [`${CI}/new.md`]: decision(
        'supersedes: [gone.md, ../../../Brain-Handbook/index.md, /etc/x.md, ../../../../mesh.yaml, "https://example.com/a.md", "#why"]\n' +
          'applies_to: ../../../personal/notes/reading-list.md\n',
      ),
    });
    expect(graph.edges).toStrictEqual([]);
  });

  it("a brain's own link field is an edge on schema 2", async () => {
    const graph = await graphOf(
      {
        [`${P}/types/runbook.yaml`]: 'description: How to run a service.\nfields:\n  service: { kind: link }\n',
        [`${CI}/restart.md`]: note('runbook', 'service: runner-pools.md\n'),
      },
      2,
    );
    expect(graph.edges).toStrictEqual([edge('restart.md', 'service', 'runner-pools.md')]);
  });

  it('notes in inbox/ and types/ have no edges', async () => {
    const text = decision('applies_to: ../areas/ci/runner-pools.md\n');
    const graph = await graphOf({ [`${P}/inbox/capture.md`]: text, [`${P}/types/decision.md`]: text });
    expect(graph.edges).toStrictEqual([]);
  });

  it('works without parsed links', async () => {
    const root = await workspace({ ...OLD, [`${CI}/new.md`]: decision('supersedes: old-a.md\n') });
    const graph = relationGraph(await loadWorkspace(root, { parseLinks: false }));
    expect(graph.edges).toStrictEqual([edge('new.md', 'supersedes', 'old-a.md')]);
    expect(graph.edges).toStrictEqual(relationGraph(await loadWorkspace(root)).edges);
  });

  it('body links are edges only on request', async () => {
    const ws = await loadWorkspace(await workspace({ ...OLD, [`${CI}/new.md`]: `${decision()}\nSee [x](old-a.md).\n` }));
    expect(relationGraph(ws).edges).toStrictEqual([]);
    expect(relationGraph(ws, { bodyLinks: true }).outgoing(`${CI}/new.md`)).toStrictEqual([edge('new.md', 'link', 'old-a.md')]);
  });

  it('links in a generated block are no edges', async () => {
    const readme = '# CI\n\n<!-- brain-mesh:index -->\n- [a](old-a.md)\n<!-- /brain-mesh:index -->\n\nStart with [b](old-b.md).\n';
    // With CRLF an emptied line of the block still holds a `\r`.
    for (const text of [readme, readme.replaceAll('\n', '\r\n')]) {
      const ws = await loadWorkspace(await workspace({ ...OLD, [`${CI}/README.md`]: text }));
      expect(relationGraph(ws, { bodyLinks: true }).outgoing(`${CI}/README.md`)).toStrictEqual([edge('README.md', 'link', 'old-b.md')]);
    }
  });

  it('the lines of a generated block count the frontmatter', async () => {
    const readme = `${note('area')}\n<!-- brain-mesh:index -->\n- [a](old-a.md)\n<!-- /brain-mesh:index -->\n\nStart with [b](old-b.md).\n`;
    const ws = await loadWorkspace(await workspace({ ...OLD, [`${CI}/README.md`]: readme }));
    expect(relationGraph(ws, { bodyLinks: true }).outgoing(`${CI}/README.md`)).toStrictEqual([edge('README.md', 'link', 'old-b.md')]);
  });

  it('a self relation and a self body link are edges', async () => {
    const ws = await loadWorkspace(await workspace({ [`${CI}/new.md`]: `${decision('supersedes: new.md\n')}\n[top](new.md#why)\n` }));
    expect(relationGraph(ws, { bodyLinks: true }).outgoing(`${CI}/new.md`)).toStrictEqual([edge('new.md', 'link', 'new.md'), edge('new.md', 'supersedes', 'new.md')]);
  });

  it('a body link and a relation to the same note are two edges', async () => {
    const text = `${decision('supersedes: old-a.md\n')}\nReplaces [the old one](old-a.md), see [again][r].\n\n[r]: ./old-a.md#why\n`;
    const ws = await loadWorkspace(await workspace({ ...OLD, [`${CI}/new.md`]: text }));
    expect(relationGraph(ws, { bodyLinks: true }).outgoing(`${CI}/new.md`)).toStrictEqual([edge('new.md', 'link', 'old-a.md'), edge('new.md', 'supersedes', 'old-a.md')]);
  });

  it('images, folders and external links are no edges', async () => {
    const links = [
      '![embedded](old-a.md)',
      '![diagram](images/cache-diagram.png)',
      '[png](images/cache-diagram.png)',
      '[folder](images)',
      '[unmounted folder](../../../brain-sre/notes/)',
      '[site](https://example.com/a.md)',
      '[anchor](#why)',
      '[gone](gone.md)',
    ];
    const ws = await loadWorkspace(await workspace({ ...OLD, [`${CI}/new.md`]: `${decision()}\n${links.join('\n')}\n` }));
    expect(relationGraph(ws, { bodyLinks: true }).outgoing(`${CI}/new.md`)).toStrictEqual([]);
  });

  it('a body link to a note of an unmounted brain is an edge', async () => {
    const ws = await loadWorkspace(await workspace({ [`${CI}/new.md`]: `${decision()}\n[a](../../../brain-sre/notes/a.md)\n` }));
    expect(relationGraph(ws, { bodyLinks: true }).outgoing(`${CI}/new.md`)).toStrictEqual([
      { from: `${CI}/new.md`, to: 'brains/brain-sre/notes/a.md', rel: 'link', fromBrain: 'brain-team-platform', toBrain: 'brain-sre', mounted: false },
    ]);
  });

  it('body links count only from the files search reads', async () => {
    const link = (up: string) => `# Test

[a](${up}areas/ci/old-a.md)
`;
    const ws = await loadWorkspace(
      await workspace({
        ...OLD,
        [`${P}/AGENTS.md`]: link(''),
        [`${P}/CLAUDE.md`]: link(''),
        [`${P}/types/decision.md`]: link('../'),
        [`${P}/.drafts/a.md`]: link('../'),
        [`${P}/inbox/capture.md`]: link('../'),
        [`${P}/daily/2026-11-21.md`]: link('../'),
      }),
    );
    expect(relationGraph(ws, { bodyLinks: true }).incoming(`${CI}/old-a.md`).map((e) => e.from)).toStrictEqual([
      `${P}/daily/2026-11-21.md`,
      `${P}/inbox/capture.md`,
    ]);
  });
});
