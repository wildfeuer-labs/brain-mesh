import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../../helpers/cli.js';
import { tempDir } from '../../helpers/fixtures.js';
import { decision, fullWorkspace, note, removePath, schemaWorkspace, writeFiles } from '../../helpers/workspace.js';

const CI = 'brains/brain-team-platform/areas/ci';
const HANDBOOK = 'brains/brain-handbook/areas/engineering';
const NEW = `${CI}/new.md`;
const MID = `${HANDBOOK}/mid.md`;
const OLD = 'brains/brain-sre/notes/old.md';

const plan = (summary: string, supersedes: string) =>
  `---\ntype: decision\nsummary: ${summary}\nsupersedes: ${supersedes}\nupdated: 2026-11-21\n---\n# Test\n`;

/** A supersedes chain across two brains, ending in a brain that isn't mounted. */
const chain = () =>
  schemaWorkspace(
    {
      [NEW]: plan('New plan', '../../../brain-handbook/areas/engineering/mid.md'),
      [MID]: plan('Middle plan', '../../../brain-sre/notes/old.md'),
    },
    3,
    ['brain-team-platform', 'brain-handbook'],
  );

const head = { title: 'Test', type: 'decision', summary: 'Middle plan' };
const toMid = { hop: 1, rel: 'supersedes', direction: 'out', via: NEW, path: MID, brain: 'brain-handbook', ...head, unmounted: false };
const toOld = { hop: 2, rel: 'supersedes', direction: 'out', via: MID, path: OLD, brain: 'brain-sre', title: null, type: null, summary: null, unmounted: true };

describe('related command', () => {
  it('returns the entries as JSON', async () => {
    const r = await run(['related', NEW, '--json'], await chain());
    expect(r.code).toBe(0);
    expect(r.json()).toStrictEqual({
      ok: true,
      command: 'related',
      data: {
        path: NEW,
        brain: 'brain-team-platform',
        title: 'Test',
        type: 'decision',
        summary: 'New plan',
        rel: null,
        depth: 1,
        brains: ['personal', 'brain-team-platform', 'brain-handbook', 'brain-ideas'],
        related: [toMid],
        more: [MID],
      },
      warnings: [],
    });
  });

  it('--rel and --depth follow the chain across brains', async () => {
    const r = await run(['related', NEW, '--rel', 'supersedes', '--depth', '2', '--json'], await chain());
    expect(r.code).toBe(0);
    expect(r.json().data).toMatchObject({ rel: 'supersedes', depth: 2 });
    expect(r.json().data.related).toStrictEqual([toMid, toOld]);
  });

  it('--brain', async () => {
    const root = await chain();
    const r = await run(['related', MID, '--brain', 'brain-team-platform', '--json'], root);
    expect(r.json().data.brains).toStrictEqual(['brain-team-platform']);
    expect(r.json().data.related).toMatchObject([{ direction: 'in', path: NEW }]);
    expect((await run(['related', MID, '--brain', 'nope', '--json'], root)).json().error.code).toBe('E_UNKNOWN_BRAIN');
    for (const b of ['', ',']) {
      const empty = await run(['related', MID, '--brain', b, '--json'], root);
      expect(empty.code, b).toBe(2);
      expect(empty.json().error).toMatchObject({ code: 'E_USAGE', message: '--brain needs at least one brain id' });
    }
  });

  it('body links are listed without --rel and with --rel link', async () => {
    const x = `${CI}/x.md`;
    const root = await schemaWorkspace({
      [x]: `${decision('supersedes: a.md\n')}\n[b](b.md)\n`,
      [`${CI}/a.md`]: decision(),
      [`${CI}/b.md`]: decision(),
    });
    const paths = async (...options: string[]) =>
      (await run(['related', x, ...options, '--json'], root)).json().data.related.map((e: { rel: string; path: string }) => `${e.rel} ${e.path}`);
    expect(await paths()).toStrictEqual([`link ${CI}/b.md`, `supersedes ${CI}/a.md`]);
    expect(await paths('--rel', 'link')).toStrictEqual([`link ${CI}/b.md`]);
    expect(await paths('--rel', 'supersedes')).toStrictEqual([`supersedes ${CI}/a.md`]);
  });

  it('a misspelled --rel is a usage error that lists the known names', async () => {
    const r = await run(['related', NEW, '--rel', 'superseeds', '--json'], await chain());
    expect(r.code).toBe(2);
    expect(r.json().error).toStrictEqual({
      code: 'E_USAGE',
      message: 'unknown relation: superseeds; known: applies_to, depends_on, link, part_of, supersedes',
    });
  });

  it('--rel supersedes with only schema 1 brains is empty', async () => {
    const root = await fullWorkspace();
    const x = `${CI}/x.md`;
    // The target exists, so the empty result shows that schema 1 ignores the field.
    await writeFiles(root, { [x]: note('note', 'supersedes: runner-pools.md\n') });
    const r = await run(['related', x, '--rel', 'supersedes', '--json'], root);
    expect(r.code).toBe(0);
    expect(r.json().data.related).toStrictEqual([]);
  });

  it('--brain with a mount that is not cloned warns and keeps its entries', async () => {
    const root = await chain();
    const mesh = await readFile(join(root, 'mesh.yaml'), 'utf8');
    await writeFiles(root, { 'mesh.yaml': `${mesh.trimEnd()}\n  - id: brain-sre\n    mode: read\n` });
    const r = await run(['related', MID, '--brain', 'brain-sre', '--json'], root);
    expect(r.code).toBe(0);
    expect(r.json().data.related).toStrictEqual([{ ...toOld, hop: 1 }]);
    expect(r.json().warnings).toStrictEqual([{ code: 'W_BRAIN_MISSING', message: 'brain brain-sre is not cloned in this workspace; skipped' }]);
  });

  it('without --brain, a mount that is not cloned warns', async () => {
    const root = await chain();
    await removePath(root, 'brains/brain-handbook');
    const missing = [{ code: 'W_BRAIN_MISSING', message: 'brain brain-handbook is not cloned in this workspace; skipped' }];
    expect((await run(['related', NEW, '--json'], root)).json().warnings).toStrictEqual(missing);
    expect((await run(['related', NEW, '--brain', 'brain-team-platform', '--json'], root)).json().warnings).toStrictEqual([]);
    expect((await run(['search', 'plan', '--json'], root)).json().warnings).toStrictEqual(missing);
  });

  it('warnings of loading the workspace reach the envelope', async () => {
    const root = await chain();
    await removePath(root, 'brains/brain-handbook/.git');
    const r = await run(['related', NEW, '--json'], root);
    expect(r.code).toBe(0);
    expect(r.json().warnings).toStrictEqual([
      { code: 'W_GIT_STATUS', message: 'could not check brain-handbook for uncommitted changes: brains/brain-handbook has no .git' },
    ]);
  });

  it('relations that were not read give a warning, with exit code 0', async () => {
    const x = `${CI}/x.md`;
    const root = await schemaWorkspace({ [x]: decision('supersedes: gone.md\n') });
    const r = await run(['related', x, '--rel', 'supersedes', '--json'], root);
    expect(r.code).toBe(0);
    expect(r.json().warnings).toMatchObject([{ code: 'W_RELATIONS_UNREAD' }]);
    expect((await run(['related', x, '--rel', 'link', '--json'], root)).json().warnings).toStrictEqual([]);
  });

  describe('with an invalid mesh.yaml', () => {
    const x = 'brains/personal/notes/x.md';
    const suffix = '; mesh.yaml is invalid, so only the personal brain is loaded';
    const broken = async () => {
      const root = await fullWorkspace();
      await writeFiles(root, { [x]: '# X\n', 'mesh.yaml': 'version: 1\n' });
      return root;
    };

    it('warns that only the personal brain was read', async () => {
      const root = await broken();
      const r = await run(['related', x, '--json'], root);
      expect(r.code).toBe(0);
      const [warning, ...rest] = r.json().warnings;
      expect(rest).toStrictEqual([]);
      expect(warning.code).toBe('W_MESH_INVALID');
      expect(warning.message).toMatch(/^mesh\.yaml is invalid \(.+\), so only the personal brain was read; the answer may be incomplete$/);
      expect((await run(['search', 'x', '--json'], root)).json().warnings).toStrictEqual([warning]);
    });

    it('the not-found errors say so', async () => {
      const root = await broken();
      const gone = await run(['related', NEW, '--json'], root);
      expect(gone.code).toBe(1);
      expect(gone.json().error).toStrictEqual({ code: 'E_NOTE_NOT_FOUND', message: `no note at ${NEW}${suffix}` });
      const brain = await run(['related', x, '--brain', 'brain-handbook', '--json'], root);
      expect(brain.code).toBe(2);
      expect(brain.json().error).toStrictEqual({ code: 'E_UNKNOWN_BRAIN', message: `unknown brain: brain-handbook${suffix}` });
      expect((await run(['search', 'x', '--brain', 'brain-handbook', '--json'], root)).json().error.message).toBe(`unknown brain: brain-handbook${suffix}`);
      expect((await run(['related', x, '--rel', 'nope', '--json'], root)).json().error.message).not.toContain('mesh.yaml');
    });
  });

  it.each(['0', '4', '1.5', 'x'])('--depth %s is a usage error', async (depth) => {
    const r = await run(['related', NEW, '--depth', depth, '--json'], await chain());
    expect(r.code).toBe(2);
    expect(r.json().error).toStrictEqual({ code: 'E_USAGE', message: '--depth must be 1, 2 or 3' });
  });

  it('a missing note', async () => {
    const r = await run(['related', 'gone.md', '--json'], await fullWorkspace());
    expect(r.code).toBe(1);
    expect(r.json().error).toStrictEqual({ code: 'E_NOTE_NOT_FOUND', message: 'no note at gone.md' });
  });

  it('outside a workspace', async () => {
    const r = await run(['related', 'a.md', '--json'], await tempDir());
    expect(r.json().error.code).toBe('E_NO_WORKSPACE');
  });

  it('human output', async () => {
    const r = await run(['related', NEW, '--rel', 'supersedes', '--depth', '2'], await chain());
    expect(r.err).toBe('');
    expect(r.out).toBe(
      `${NEW}  New plan\n` +
        `1 → supersedes  ${MID}  Middle plan\n` +
        `2 → supersedes  ${OLD}  (not mounted)  via ${MID}\n` +
        'related: 2 links\n',
    );
  });

  it('human output names the notes to go on from', async () => {
    const r = await run(['related', NEW, '--rel', 'supersedes'], await chain());
    expect(r.out).toBe(`${NEW}  New plan\n1 → supersedes  ${MID}  Middle plan\nmore after hop 1 from: ${MID}\nrelated: 1 link\n`);
  });

  it('human output of a backlink, with the title when there is no summary', async () => {
    const x = `${CI}/x.md`;
    const y = `${CI}/y.md`;
    const root = await fullWorkspace();
    await writeFiles(root, { [x]: '# The target\n', [y]: '# The source\n\n[x](x.md)\n' });
    const r = await run(['related', x], root);
    expect(r.out).toBe(`${x}  The target\n1 ← link  ${y}  The source\nrelated: 1 link\n`);
  });

  it('human output keeps every entry on one line', async () => {
    const x = `${CI}/x.md`;
    const y = `${CI}/y.md`;
    const folded = (summary: string) => `---\ntype: decision\nsummary: |\n  ${summary}\n  second   line\nupdated: 2026-11-21\n---\n# Test\n`;
    const root = await schemaWorkspace({ [x]: `${folded('The start')}\n[y](y.md)\n`, [y]: folded('The target') });
    const r = await run(['related', x], root);
    expect(r.out).toBe(`${x}  The start second line\n1 → link  ${y}  The target second line\nrelated: 1 link\n`);
    expect((await run(['related', x, '--json'], root)).json().data.related[0].summary).toBe('The target\nsecond   line\n');
  });

  it('human output of a note that is not loaded has the file name', async () => {
    const x = 'brains/personal/notes/x.md';
    const target = `${CI}/runner-pools.md`;
    const root = await fullWorkspace();
    // With an invalid mesh.yaml only the personal brain is loaded.
    await writeFiles(root, { [x]: `# X\n\n[pools](../../../${target})\n`, 'mesh.yaml': 'version: [\n' });
    const r = await run(['related', x], root);
    expect(r.out).toBe(`${x}  X\n1 → link  ${target}  runner-pools.md\nrelated: 1 link\n`);
  });
});
