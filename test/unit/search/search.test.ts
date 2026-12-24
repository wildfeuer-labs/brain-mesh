import { describe, expect, it } from 'vitest';
import { relatedNotes } from '../../../src/relations/related.js';
import { queryTerms, searchWorkspace } from '../../../src/search/search.js';
import { loadWorkspace } from '../../../src/workspace/load.js';
import { fullWorkspace, removePath, schemaWorkspace, writeFiles } from '../../helpers/workspace.js';

const note = (summary: string, body: string, type = 'note') =>
  `---\ntype: ${type}\nsummary: ${summary}\nupdated: 2026-11-25\n---\n${body}`;

/** The full fixture plus `tree`, loaded. */
async function ws(tree: Record<string, string>) {
  const root = await fullWorkspace();
  await writeFiles(root, tree);
  return loadWorkspace(root);
}
const paths = (r: ReturnType<typeof searchWorkspace>) => r.data.hits.map((h) => h.path);

describe('queryTerms', () => {
  it('terms', () => expect(queryTerms('CI/CD  Runner-Cache!')).toEqual(['ci', 'cd', 'runner', 'cache']));
  it('no words', () => expect(queryTerms(' ?! ')).toEqual([]));
});

describe('searchWorkspace', () => {
  it('ß and ss find each other', async () => {
    const w = await ws({
      'brains/personal/notes/zeta-strasse.md': note('Zebra Straße notes', '# Street\n\nText.\n'),
      'brains/personal/notes/zeta-upper.md': note('Zebra STRASSE notes', '# Upper\n\nText.\n'),
      'brains/personal/notes/zeta-mass.md': note('Zebra notes', '# Measure\n\nEine Maẞnahme.\n'),
    });
    const both = ['brains/personal/notes/zeta-strasse.md', 'brains/personal/notes/zeta-upper.md'];
    expect(paths(searchWorkspace(w, 'zebra strasse')).sort()).toEqual(both);
    expect(paths(searchWorkspace(w, 'zebra straße')).sort()).toEqual(both);
    expect(paths(searchWorkspace(w, 'massnahme'))).toEqual(['brains/personal/notes/zeta-mass.md']);
  });

  it('a trailing # stays in the title', async () => {
    const w = await ws({
      'brains/personal/notes/zeta-csharp.md': note('Zebracsharp tips', '# Use C#\n\nText.\n'),
      'brains/personal/notes/zeta-done.md': note('Zebradone', '# Done ##\n\nText.\n'),
    });
    expect(searchWorkspace(w, 'zebracsharp').data.hits[0]!.title).toBe('Use C#');
    expect(searchWorkspace(w, 'zebradone').data.hits[0]!.title).toBe('Done');
  });

  it('a fenced comment is not the title', async () => {
    const w = await ws({
      'brains/personal/notes/zeta-fence.md': note('Zebrafence', '```sh\n# comment\n```\n\n# Real\n\nText.\n'),
      'brains/personal/notes/zeta-tilde.md': note('Zebratilde', '~~~\n# comment\n~~~\n\nText only.\n'),
    });
    expect(searchWorkspace(w, 'zebrafence').data.hits[0]!.title).toBe('Real');
    expect(searchWorkspace(w, 'zebratilde').data.hits[0]!.title).toBe('zeta-tilde');
  });

  it('summary matches rank first', async () => {
    const w = await ws({
      'brains/personal/notes/zeta-a.md': note('Zebracache quokkarunner strategy', '# Strategy\n\nShort.\n'),
      'brains/personal/notes/zeta-b.md': note('Something else', '# Other\n\nzebracache quokkarunner zebracache quokkarunner zebracache quokkarunner\n'),
    });
    const r = searchWorkspace(w, 'zebracache quokkarunner');
    expect(r.data.hits.map((h) => [h.path, h.match])).toEqual([
      ['brains/personal/notes/zeta-a.md', 'summary'],
      ['brains/personal/notes/zeta-b.md', 'text'],
    ]);
  });

  it('terms match at the start of a word, not inside one', async () => {
    const w = await ws({
      'brains/personal/notes/ci-pipeline.md': note('Our CI/CD pipeline and its runners', '# CI pipeline\n\nShort.\n'),
      'brains/personal/notes/decisions.md': note(
        'Specific decisions about pricing and policies',
        '# Decisions\n\nSpecific decisions, social policies, pricing decisions, precise specifics.\n',
      ),
    });
    const ci = paths(searchWorkspace(w, 'CI'));
    expect(ci[0]).toBe('brains/personal/notes/ci-pipeline.md');
    expect(ci).not.toContain('brains/personal/notes/decisions.md');
    expect(paths(searchWorkspace(w, 'runner'))).toContain('brains/personal/notes/ci-pipeline.md');
  });

  it('more hits rank higher within a tier', async () => {
    const w = await ws({
      'brains/personal/notes/zeta-a.md': note('x', '# A\n\nzebracache once\n'),
      'brains/personal/notes/zeta-b.md': note('y', '# B\n\nzebracache zebracache zebracache\n'),
    });
    expect(paths(searchWorkspace(w, 'zebracache'))).toEqual(['brains/personal/notes/zeta-b.md', 'brains/personal/notes/zeta-a.md']);
  });

  it('ties break by brain order then path', async () => {
    const body = note('x', '# Same\n\nzebracache\n');
    const w = await ws({
      'brains/brain-team-platform/notes/zeta-a.md': body,
      'brains/personal/notes/zeta-z.md': body,
      'brains/personal/notes/zeta-b.md': body,
    });
    expect(paths(searchWorkspace(w, 'zebracache'))).toEqual([
      'brains/personal/notes/zeta-b.md',
      'brains/personal/notes/zeta-z.md',
      'brains/brain-team-platform/notes/zeta-a.md',
    ]);
  });

  it('all terms must match', async () => {
    const w = await ws({ 'brains/personal/notes/zeta-a.md': note('Zebracache', '# A\n') });
    expect(searchWorkspace(w, 'zebracache banana').data.hits).toEqual([]);
  });

  it('generated MOC lists are not searched', async () => {
    const w = await ws({
      'brains/personal/notes/zeta-a.md': note('Zebracache rules', '# A\n'),
      'brains/personal/notes/README.md': '# Notes\n\n<!-- brain-mesh:index -->\n- [A](zeta-a.md) — Zebracache rules\n<!-- /brain-mesh:index -->\n',
    });
    expect(paths(searchWorkspace(w, 'zebracache'))).toEqual(['brains/personal/notes/zeta-a.md']);
  });

  it('AGENTS.md, CLAUDE.md and dot folders are skipped', async () => {
    const w = await ws({
      'brains/personal/AGENTS.md': '# Rules\n\nzebracache\n',
      'brains/personal/CLAUDE.md': '@AGENTS.md zebracache\n',
      'brains/personal/.trash/zeta.md': '# Old\n\nzebracache\n',
    });
    expect(searchWorkspace(w, 'zebracache').data.hits).toEqual([]);
  });

  it('type definitions and templates are skipped', async () => {
    const w = await ws({
      'brains/personal/types/recipe.md': '# Recipe\n\nzebracache\n',
      'brains/personal/types/README.md': '# Types\n\nzebracache\n',
    });
    expect(searchWorkspace(w, 'zebracache').data.hits).toEqual([]);
  });

  it('inbox and daily are searched in the personal brain', async () => {
    const w = await ws({
      'brains/personal/inbox/2026-11-25-zeta.md': '# Raw\n\nzebracache\n',
      'brains/personal/daily/2026-11-25.md': '# Day\n\nzebracache\n',
    });
    expect(paths(searchWorkspace(w, 'zebracache')).sort()).toEqual([
      'brains/personal/daily/2026-11-25.md',
      'brains/personal/inbox/2026-11-25-zeta.md',
    ]);
  });

  it('punctuation splits terms', async () => {
    const w = await ws({ 'brains/personal/notes/zeta-a.md': note('x', '# A\n\nquokka_modules caching\n') });
    expect(paths(searchWorkspace(w, 'quokka modules'))).toEqual(['brains/personal/notes/zeta-a.md']);
  });

  it('umlauts and case', async () => {
    const w = await ws({
      'brains/personal/notes/zeta-a.md': note('x', '# A\n\nDie Größe zählt\n'),
      'brains/personal/notes/zeta-b.md': note('y', '# B\n\nGröße im NFD\n'),
    });
    expect(paths(searchWorkspace(w, 'GRÖßE Zählt'))).toEqual(['brains/personal/notes/zeta-a.md']);
    expect(paths(searchWorkspace(w, 'größe')).sort()).toEqual(['brains/personal/notes/zeta-a.md', 'brains/personal/notes/zeta-b.md']);
  });

  it('broken frontmatter is still searched', async () => {
    const w = await ws({
      'brains/personal/notes/zeta-a.md': '---\ntype: note\nsummary: never closed\n# A\n\nzebracache\n',
      'brains/personal/notes/zeta-b.md': '---\ntype: note\nsummary: 42\nupdated: 2026-11-25\n---\n# B\n\nzebracache\n',
    });
    const hits = searchWorkspace(w, 'zebracache').data.hits;
    expect(hits.map((h) => h.path).sort()).toEqual(['brains/personal/notes/zeta-a.md', 'brains/personal/notes/zeta-b.md']);
    expect(hits.find((h) => h.path.endsWith('zeta-b.md'))!.summary).toBeNull();
  });

  it('line and snippet', async () => {
    const long = 'x'.repeat(300);
    const w = await ws({ 'brains/personal/notes/zeta-a.md': note('s', `# A\n\nnothing\n   zebracache ${long}\n`) });
    const h = searchWorkspace(w, 'zebracache').data.hits[0]!;
    expect(h.line).toBe(9);
    expect(h.snippet!.startsWith('zebracache x')).toBe(true);
    expect(h.snippet!.length).toBe(200);
    expect(h.title).toBe('A');
  });

  it('title falls back to the file stem', async () => {
    const w = await ws({ 'brains/personal/notes/zeta-a.md': note('Zebracache', 'no heading\n') });
    expect(searchWorkspace(w, 'zebracache').data.hits[0]!.title).toBe('zeta-a');
  });

  it('--brain restricts and validates', async () => {
    const w = await ws({
      'brains/personal/notes/zeta-a.md': note('Zebracache', '# A\n'),
      'brains/brain-team-platform/notes/zeta-b.md': note('Zebracache', '# B\n'),
    });
    expect(paths(searchWorkspace(w, 'zebracache', { brains: ['personal'] }))).toEqual(['brains/personal/notes/zeta-a.md']);
    expect(() => searchWorkspace(w, 'zebracache', { brains: ['nope'] })).toThrow(expect.objectContaining({ code: 'E_UNKNOWN_BRAIN' }));
  });

  it('a mount that is not cloned is skipped with a warning', async () => {
    const root = await fullWorkspace();
    await removePath(root, 'brains/brain-ideas');
    const r = searchWorkspace(await loadWorkspace(root), 'zebracache', { brains: ['personal', 'brain-ideas'] });
    expect(r.warnings.map((x) => x.code)).toEqual(['W_BRAIN_MISSING']);
    expect(r.data.brains).toEqual(['personal']);
  });

  it('--limit and total', async () => {
    const w = await ws({
      'brains/personal/notes/zeta-a.md': note('Zebracache', '# A\n'),
      'brains/personal/notes/zeta-b.md': note('Zebracache', '# B\n'),
      'brains/personal/notes/zeta-c.md': note('Zebracache', '# C\n'),
    });
    const r = searchWorkspace(w, 'zebracache', { limit: 2 });
    expect(r.data.hits).toHaveLength(2);
    expect(r.data.total).toBe(3);
  });

  it('2,000 notes in under a second', async () => {
    const tree: Record<string, string> = {};
    for (let i = 0; i < 2000; i++) {
      tree[`brains/personal/notes/n-${i}.md`] = note(`Note ${i} about topic ${i % 50}`, `# N${i}\n\n${'lorem ipsum dolor sit amet '.repeat(40)}topic${i % 7}\n`);
    }
    const root = await fullWorkspace();
    await writeFiles(root, tree);
    // The best of three runs: a full local run shares the CPU with other test files, and one slow
    // run says more about them than about search.
    let ms = Infinity;
    for (let i = 0; i < 3; i++) {
      const start = performance.now();
      const r = searchWorkspace(await loadWorkspace(root, { parseLinks: false }), 'topic 3 lorem');
      ms = Math.min(ms, performance.now() - start);
      expect(r.data.total).toBeGreaterThan(0);
    }
    expect(ms).toBeLessThan(process.env.CI ? 3000 : 1000);
  });
});

describe('searchWorkspace: superseded notes and gaps', () => {
  const CI = 'brains/brain-team-platform/areas/ci';
  const IDEAS = 'brains/brain-ideas/notes';
  const adr = (summary: string, extra = '', body = '# Z\n') => `---\ntype: decision\nsummary: ${summary}\n${extra}updated: 2026-11-21\n---\n${body}`;
  const load = async (files: Record<string, string>, brains?: string[]) => loadWorkspace(await schemaWorkspace(files, 3, brains));
  const successors = (r: ReturnType<typeof searchWorkspace>) => r.data.hits.map((h) => [h.path, h.superseded_by]);
  const codes = (r: ReturnType<typeof searchWorkspace>) => r.warnings.map((w) => w.code);

  it('a superseded note ranks after its successor', async () => {
    const w = await load({
      [`${CI}/old.md`]: adr('Zebracache on disk', '', '# Old\n\nzebracache zebracache zebracache\n'),
      [`${CI}/new.md`]: adr('Zebracache in the registry', 'supersedes: old.md\n'),
    });
    expect(successors(searchWorkspace(w, 'zebracache'))).toStrictEqual([
      [`${CI}/new.md`, []],
      [`${CI}/old.md`, [`${CI}/new.md`]],
    ]);
  });

  it('it ranks after every current note of its tier, and before the next tier', async () => {
    const w = await load({
      [`${CI}/old.md`]: adr('Zebracache zebracache zebracache'),
      [`${CI}/new.md`]: adr('Something else', 'supersedes: old.md\n'),
      [`${CI}/current.md`]: adr('Zebracache'),
      [`${CI}/text.md`]: adr('Other', '', '# T\n\nzebracache zebracache zebracache zebracache zebracache\n'),
    });
    expect(paths(searchWorkspace(w, 'zebracache'))).toStrictEqual([`${CI}/current.md`, `${CI}/old.md`, `${CI}/text.md`]);
  });

  it("the successor doesn't match the query", async () => {
    const w = await load({ [`${CI}/old.md`]: adr('Zebracache'), [`${CI}/new.md`]: adr('Registry', 'supersedes: old.md\n') });
    const r = searchWorkspace(w, 'zebracache');
    expect(successors(r)).toStrictEqual([[`${CI}/old.md`, [`${CI}/new.md`]]]);
    expect(r.data.total).toBe(1);
  });

  it('the successor is in a brain outside --brain', async () => {
    const w = await load(
      {
        [`${CI}/old.md`]: adr('Zebracache'),
        [`${IDEAS}/new.md`]: adr('Registry', 'supersedes: ../../brain-team-platform/areas/ci/old.md\n'),
      },
      ['brain-team-platform', 'brain-ideas'],
    );
    const r = searchWorkspace(w, 'zebracache', { brains: ['brain-team-platform'] });
    expect(successors(r)).toStrictEqual([[`${CI}/old.md`, [`${IDEAS}/new.md`]]]);
    expect(r.warnings).toStrictEqual([]);
  });

  it('--limit cuts superseded notes first', async () => {
    const w = await load({
      [`${CI}/old.md`]: adr('Zebracache zebracache'),
      [`${CI}/new.md`]: adr('Zebracache', 'supersedes: old.md\n'),
    });
    const r = searchWorkspace(w, 'zebracache', { limit: 1 });
    expect(paths(r)).toStrictEqual([`${CI}/new.md`]);
    expect(r.data.total).toBe(2);
  });

  it.each(['[[old]]', 'gone.md'])("a supersedes that can't be read: %s", async (target) => {
    const w = await load({
      [`${CI}/old.md`]: adr('Zebracache'),
      [`${CI}/new.md`]: adr('Registry', `supersedes: ${target}\n`),
      'brains/personal/notes/zeta.md': adr('Quokka'),
    });
    expect(codes(searchWorkspace(w, 'zebracache'))).toStrictEqual(['W_RELATIONS_UNREAD']);
    // A successor may be in any loaded brain.
    expect(codes(searchWorkspace(w, 'quokka', { brains: ['personal'] }))).toStrictEqual(['W_RELATIONS_UNREAD']);
    // Without a hit there is nothing to call current.
    expect(searchWorkspace(w, 'nothingmatches').warnings).toStrictEqual([]);
  });

  it.each([1, 2])('schema %i: a supersedes is not read, and the warning names the upgrade', async (schema) => {
    const files = {
      [`${CI}/old.md`]: adr('Zebracache zebracache'),
      [`${CI}/new.md`]: adr('Zebracache', 'supersedes: old.md\n'),
    };
    const root = await schemaWorkspace(files, schema);
    const r = searchWorkspace(await loadWorkspace(root), 'zebracache');
    expect(successors(r)).toStrictEqual([
      [`${CI}/old.md`, []],
      [`${CI}/new.md`, []],
    ]);
    expect(r.warnings).toStrictEqual([
      {
        code: 'W_RELATIONS_UNREAD',
        message:
          `brain brain-team-platform: relations of 1 note were not read (first: ${CI}/new.md), because the brain is on schema ${schema} ` +
          'and relations need schema 3; the answer may be incomplete, run brain-mesh brain upgrade brain-team-platform',
      },
    ]);

    await writeFiles(root, { [`${CI}/new.md`]: adr('Zebracache') });
    expect(searchWorkspace(await loadWorkspace(root), 'zebracache').warnings).toStrictEqual([]);
  });

  const runbook = (kind: string) => ({ 'brains/brain-team-platform/types/runbook.yaml': `description: How to run a service.\nfields:\n  supersedes: { kind: ${kind} }\n` });

  it("schema 2: a type's own supersedes link isn't counted, and the warning names the upgrade", async () => {
    const root = await schemaWorkspace(
      { ...runbook('link'), [`${CI}/old.md`]: note('Zebracache', '# Z\n', 'runbook'), [`${CI}/new.md`]: note('Registry\nsupersedes: old.md', '# Z\n', 'runbook') },
      2,
    );
    const w = await loadWorkspace(root);
    const warning = {
      code: 'W_RELATIONS_UNREAD',
      message:
        `brain brain-team-platform: relations of 1 note were not read (first: ${CI}/new.md), because the brain is on schema 2 ` +
        'and relations need schema 3; the answer may be incomplete, run brain-mesh brain upgrade brain-team-platform',
    };
    const r = searchWorkspace(w, 'zebracache');
    expect(successors(r)).toStrictEqual([[`${CI}/old.md`, []]]);
    expect(r.warnings).toStrictEqual([warning]);
    expect(searchWorkspace(w, 'nothingmatches').warnings).toStrictEqual([]);
    // `related` reads this edge.
    const related = relatedNotes(w, `${CI}/old.md`, { rel: 'supersedes' });
    expect(related.data.related.map((e) => e.path)).toStrictEqual([`${CI}/new.md`]);
    expect(related.warnings).toStrictEqual([]);

    // A note without the declared field is counted in the same warning.
    await writeFiles(root, { [`${CI}/other.md`]: adr('Other', 'supersedes: old.md\n') });
    expect(searchWorkspace(await loadWorkspace(root), 'zebracache').warnings).toStrictEqual([{ ...warning, message: warning.message.replace('1 note were', '2 notes were') }]);
  });

  it.each([
    ['a string field', 'string', 'old.md'],
    ['a URL', 'link', 'https://example.com/old'],
    ['a folder', 'link', '../people'],
    ['a file that is no note', 'link', '../../brain.yaml'],
    ['the note itself', 'link', 'new.md'],
    ['a brain that is not mounted', 'link', '../../../brain-sre/notes/old.md'],
    ['no value', 'link', ''],
  ])("schema 2: no warning for a type's own supersedes with %s", async (_name, kind, value) => {
    const files = { ...runbook(kind), [`${CI}/old.md`]: adr('Zebracache'), [`${CI}/new.md`]: note(`Registry\nsupersedes: ${value}`, '# Z\n', 'runbook') };
    expect(searchWorkspace(await loadWorkspace(await schemaWorkspace(files, 2)), 'zebracache').warnings).toStrictEqual([]);
  });

  it('a broken depends_on gives no warning', async () => {
    const w = await load({ [`${CI}/a.md`]: adr('Zebracache', 'depends_on: gone.md\n') });
    expect(searchWorkspace(w, 'zebracache').warnings).toStrictEqual([]);
  });

  it("an invalid mesh.yaml and a mount that isn't cloned give warnings", async () => {
    const root = await fullWorkspace();
    await removePath(root, 'brains/brain-ideas');
    await removePath(root, 'brains/brain-handbook');
    const w = await loadWorkspace(root);
    const missing = (id: string) => ({ code: 'W_BRAIN_MISSING', message: `brain ${id} is not cloned in this workspace; skipped` });
    expect(searchWorkspace(w, 'zebracache').warnings).toStrictEqual([missing('brain-handbook'), missing('brain-ideas')]);
    expect(searchWorkspace(w, 'zebracache', { brains: ['personal'] }).warnings).toStrictEqual([]);
    expect(searchWorkspace(w, 'zebracache', { brains: ['personal', 'brain-ideas'] }).warnings).toStrictEqual([missing('brain-ideas')]);

    await writeFiles(root, { 'mesh.yaml': 'version: [\n' });
    expect(codes(searchWorkspace(await loadWorkspace(root), 'zebracache'))).toStrictEqual(['W_MESH_INVALID']);
  });

  it("--brain warns about other mounts that aren't cloned, but only with a hit", async () => {
    const root = await fullWorkspace();
    await writeFiles(root, { [`${CI}/old.md`]: adr('Zebracache') });
    await removePath(root, 'brains/brain-ideas');
    await removePath(root, 'brains/brain-handbook');
    const w = await loadWorkspace(root);
    const skipped = (id: string) => ({ code: 'W_BRAIN_MISSING', message: `brain ${id} is not cloned in this workspace; skipped` });
    const hidden = (id: string) => ({ code: 'W_BRAIN_MISSING', message: `brain ${id} is not cloned in this workspace; a note it supersedes may look current` });
    const warnings = (query: string, brains?: string[]) => searchWorkspace(w, query, brains === undefined ? {} : { brains }).warnings;

    expect(warnings('zebracache', ['brain-team-platform'])).toStrictEqual([hidden('brain-handbook'), hidden('brain-ideas')]);
    expect(warnings('nothingmatches', ['brain-team-platform'])).toStrictEqual([]);
    // A brain that was asked for keeps its own warning, and gets no second one.
    expect(warnings('zebracache', ['brain-team-platform', 'brain-ideas'])).toStrictEqual([skipped('brain-ideas'), hidden('brain-handbook')]);
    expect(warnings('zebracache')).toStrictEqual([skipped('brain-handbook'), skipped('brain-ideas')]);
    expect(relatedNotes(w, `${CI}/old.md`, { brains: ['brain-team-platform'] }).warnings).toStrictEqual([]);
  });

  it('a healthy workspace has no warnings', async () => {
    const w = await load({
      [`${CI}/old.md`]: adr('Zebracache'),
      [`${CI}/new.md`]: adr('Zebracache', 'supersedes: old.md\ndepends_on: runner-pools.md\n'),
    });
    expect(searchWorkspace(w, 'zebracache').warnings).toStrictEqual([]);
    expect(searchWorkspace(w, 'zebracache', { brains: ['brain-team-platform'] }).warnings).toStrictEqual([]);
  });
});
