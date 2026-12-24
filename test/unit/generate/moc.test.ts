import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { humanize, mocEntry } from '../../../src/generate/moc.js';
import { planGenerated, type PlannedFile } from '../../../src/generate/plan.js';
import { supersededBy } from '../../../src/relations/superseded.js';
import { loadWorkspace } from '../../../src/workspace/load.js';
import { decision, fullWorkspace, note, removePath, schemaWorkspace, writeFiles } from '../../helpers/workspace.js';
import { read, run, write } from '../../helpers/cli.js';

const P = 'brains/brain-team-platform';

async function mocs(root: string, brain: string): Promise<PlannedFile[]> {
  return planGenerated(await loadWorkspace(root), brain).files.filter((f) => f.code === 'moc-outdated');
}
const file = (files: PlannedFile[], path: string) => files.find((f) => f.path === path)!;

describe('humanize', () => {
  it('stem to title', () => {
    expect(humanize('runner-cache-strategy')).toBe('Runner cache strategy');
    expect(humanize('ci')).toBe('Ci');
  });
});

describe('mocEntry', () => {
  it('relative link, title, summary', () =>
    expect(mocEntry('maps', 'areas/ci/runner-cache-strategy.md', 'Runner cache strategy', 'How we cache node_modules on CI runners')).toBe(
      '- [Runner cache strategy](../areas/ci/runner-cache-strategy.md) — How we cache node_modules on CI runners\n',
    ));
  it('collapses whitespace in the summary', () => expect(mocEntry('', 'x.md', 'T', 'a\n  b')).toBe('- [T](x.md) — a b\n'));
  it('no summary', () => expect(mocEntry('', 'x.md', 'T', undefined)).toBe('- [T](x.md)\n'));
  it('MOC links survive # ? % ] and spaces', async () => {
    expect(mocEntry('notes', 'notes/c#-tips.md', 'C# [tips]', null)).toBe('- [C# \\[tips\\]](c%23-tips.md)\n');
    expect(mocEntry('notes', 'notes/my c#.md', 'T', null)).toBe('- [T](<my c%23.md>)\n');
    expect(mocEntry('', 'a?b/50%.md', 'T', null)).toBe('- [T](a%3Fb/50%25.md)\n');
    const root = await fullWorkspace();
    const body = '---\ntype: note\nsummary: Odd name.\nupdated: 2026-11-27\n---\n# Odd\n';
    for (const n of ['c#-tips.md', 'a?b.md', '50%.md', 'my c#.md']) {
      if (process.platform === 'win32' && n.includes('?')) continue; // not a valid Windows file name
      await write(root, `${P}/notes/${n}`, body);
    }
    expect((await run(['doctor', 'brain-team-platform', '--fix', '--json'], root)).code).not.toBe(3);
    const after = await run(['doctor', 'brain-team-platform', '--json'], root);
    const broken = after.json().data.findings.filter((f: { code: string }) => f.code === 'link-broken');
    expect(broken, after.out).toEqual([]);
  });
  it('angle-brackets paths with spaces', () => expect(mocEntry('notes', 'notes/a b.md', 'A b', undefined)).toBe('- [A b](<a b.md>)\n'));
  it('marks a superseded note after the summary', () =>
    expect(mocEntry('maps', 'areas/ci/runner-cache-local-disk.md', 'Runner cache on local disk', 'Old caching approach', true)).toBe(
      '- [Runner cache on local disk](../areas/ci/runner-cache-local-disk.md) — Old caching approach — superseded\n',
    ));
  it('marks a superseded note without a summary after the link', () => expect(mocEntry('', 'x.md', 'T', undefined, true)).toBe('- [T](x.md) — superseded\n'));
  it('no marker for a current note', () => {
    expect(mocEntry('', 'x.md', 'T', 'S', false)).toBe('- [T](x.md) — S\n');
    expect(mocEntry('', 'x.md', 'T', 'S')).toBe('- [T](x.md) — S\n');
  });
});

describe('mocGenerator', () => {
  it('plans every MOC of the platform brain', async () => {
    const files = await mocs(await fullWorkspace(), 'brain-team-platform');
    expect(files.map((f) => f.path)).toEqual(
      ['index.md', 'areas/ci/README.md', 'areas/people/README.md', 'notes/README.md', 'maps/ci-performance.md', 'projects/runner-migration.md']
        .map((p) => `${P}/${p}`)
        .sort(),
    );
  });

  it('area README list', async () => {
    const files = await mocs(await fullWorkspace(), 'brain-team-platform');
    expect(file(files, `${P}/areas/ci/README.md`).next).toContain(
      '<!-- brain-mesh:index -->\n' +
        '- [Runner cache strategy](runner-cache-strategy.md) — How we cache node_modules on CI runners\n' +
        '- [Runner pools](runner-pools.md) — How to size and add runner pools\n' +
        '<!-- /brain-mesh:index -->\n',
    );
  });

  it('map and project lists', async () => {
    const files = await mocs(await fullWorkspace(), 'brain-team-platform');
    for (const p of ['maps/ci-performance.md', 'projects/runner-migration.md']) {
      expect(file(files, `${P}/${p}`).next).toContain('(../areas/ci/runner-cache-strategy.md)');
    }
  });

  it('root index', async () => {
    const root = await fullWorkspace();
    const next = file(await mocs(root, 'brain-team-platform'), `${P}/index.md`).next;
    const block = next.slice(next.indexOf('<!-- brain-mesh:index -->'));
    const links = [...block.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]);
    expect(links).toEqual(['areas/ci/README.md', 'areas/people/README.md', 'maps/ci-performance.md', 'notes/README.md', 'projects/runner-migration.md']);
    await removePath(root, 'brains/brain-ideas/index.md');
    const ideas = file(await mocs(root, 'brain-ideas'), 'brains/brain-ideas/index.md');
    expect(ideas.current).toBeNull();
    expect(ideas.next.startsWith('# Ideas\n\n')).toBe(true);
  });

  it('CRLF kept', async () => {
    const root = await fullWorkspace();
    const rel = `${P}/areas/ci/README.md`;
    await write(root, rel, (await read(root, rel)).replace(/\n/g, '\r\n'));
    await run(['doctor', '--fix'], root);
    const text = await readFile(join(root, ...rel.split('/')), 'utf8');
    expect(text).toContain('<!-- brain-mesh:index -->\r\n');
    expect(text.replace(/\r\n/g, '')).not.toContain('\n');
    const again = (await run(['doctor', '--json'], root)).json().data.findings;
    expect(again.filter((f: { path: string }) => f.path === rel)).toEqual([]);
  });

  it('invalid markers', async () => {
    const root = await fullWorkspace();
    const rel = `${P}/areas/ci/README.md`;
    const broken = (await read(root, rel)) + '\n<!-- brain-mesh:index -->\n';
    await write(root, rel, broken);
    const r = await run(['doctor', '--json'], root);
    expect(r.json().data.findings).toContainEqual(expect.objectContaining({ code: 'generated-block-invalid', path: rel }));
    await run(['doctor', '--fix'], root);
    expect(await read(root, rel)).toBe(broken);
  });
});

describe('mocGenerator: superseded notes', () => {
  const CI = `${P}/areas/ci`;
  const README = `${CI}/README.md`;
  const pair = {
    [`${CI}/old.md`]: decision('maps: [ci-performance]\nproject: runner-migration\n'),
    [`${CI}/new.md`]: decision('supersedes: old.md\n'),
  };
  /** The list lines of the generated block, without hand-written links above it. */
  const lines = (text: string) => text.slice(text.indexOf('<!-- brain-mesh:index -->')).split(/\r?\n/).filter((l) => l.startsWith('- ['));
  const planned = async (root: string, path: string) => file(await mocs(root, 'brain-team-platform'), path).next;
  const marked = async (root: string) => (await mocs(root, 'brain-team-platform')).flatMap((f) => lines(f.next)).filter((l) => l.endsWith(' — superseded'));

  it('a superseded note is marked in every list it is in', async () => {
    const root = await schemaWorkspace({
      ...pair,
      [`${P}/notes/a-old.md`]: decision(),
      [`${P}/notes/z-new.md`]: decision('supersedes: a-old.md\n'),
    });
    expect(lines(await planned(root, README))).toEqual([
      '- [New](new.md) — A test note',
      '- [Old](old.md) — A test note — superseded',
      '- [Runner cache strategy](runner-cache-strategy.md) — How we cache node_modules on CI runners',
      '- [Runner pools](runner-pools.md) — How to size and add runner pools',
    ]);
    for (const list of ['maps/ci-performance.md', 'projects/runner-migration.md']) {
      expect(await planned(root, `${P}/${list}`)).toContain('- [Old](../areas/ci/old.md) — A test note — superseded\n');
    }
    expect(lines(await planned(root, `${P}/notes/README.md`))).toEqual([
      '- [A old](a-old.md) — A test note — superseded',
      '- [Build glossary](build-glossary.md) — We use one glossary for build terms',
      '- [Z new](z-new.md) — A test note',
    ]);
  });

  it('a superseded map and area README are marked in index.md', async () => {
    const root = await schemaWorkspace({ [`${CI}/new.md`]: decision('supersedes: [../../maps/ci-performance.md, README.md]\n') });
    expect(lines(await planned(root, `${P}/index.md`))).toEqual([
      '- [Ci](areas/ci/README.md) — CI runners, caches and pipelines — superseded',
      '- [People](areas/people/README.md) — Who owns what in the platform team',
      '- [Ci performance](maps/ci-performance.md) — Everything that makes CI faster — superseded',
      '- [Notes](notes/README.md)',
      '- [Runner migration](projects/runner-migration.md) — Moving runners to the new cluster',
    ]);
  });

  it('schema 1 and 2 are unchanged', async () => {
    const files = {
      [`${P}/types/runbook.yaml`]: 'description: How to run a service.\nfields:\n  supersedes: { kind: link }\n',
      [`${CI}/old.md`]: note('runbook'),
      [`${CI}/new.md`]: note('runbook', 'supersedes: old.md\n'),
    };
    for (const schema of [1, 2]) expect(await marked(await schemaWorkspace(files, schema))).toEqual([]);
  });

  it('a successor in another brain sets no marker', async () => {
    const root = await schemaWorkspace(
      {
        [`${CI}/old.md`]: decision(),
        'brains/brain-ideas/notes/new.md': decision('supersedes: ../../brain-team-platform/areas/ci/old.md\n'),
      },
      3,
      ['brain-team-platform', 'brain-ideas'],
    );
    expect([...supersededBy(await loadWorkspace(root)).keys()]).toEqual([`${CI}/old.md`]);
    expect(await marked(root)).toEqual([]);
  });

  it('a cycle marks both', async () => {
    const root = await schemaWorkspace({ [`${CI}/a.md`]: decision('supersedes: b.md\n'), [`${CI}/b.md`]: decision('supersedes: a.md\n') });
    expect(lines(await planned(root, README)).slice(0, 2)).toEqual(['- [A](a.md) — A test note — superseded', '- [B](b.md) — A test note — superseded']);
  });

  it('removing the relation removes the marker', async () => {
    const root = await schemaWorkspace(pair);
    await run(['doctor', '--fix'], root);
    expect(await read(root, README)).toContain('- [Old](old.md) — A test note — superseded\n');
    await write(root, `${CI}/new.md`, decision());
    await run(['doctor', '--fix'], root);
    expect(await read(root, README)).toContain('- [Old](old.md) — A test note\n');
  });

  it('a conflict in links_to and a CRLF README keep the markers', async () => {
    const root = await schemaWorkspace(pair);
    await write(root, README, (await read(root, README)).replace(/\n/g, '\r\n'));
    const manifest = await read(root, `${P}/brain.yaml`);
    const conflicted = manifest.replace(/^links_to:.*$/m, '<<<<<<< HEAD\nlinks_to: [brain-handbook]\n=======\nlinks_to: [brain-other]\n>>>>>>> pr');
    expect(conflicted).not.toBe(manifest);
    await writeFiles(root, { [`${P}/brain.yaml`]: conflicted });
    const first = await run(['doctor', '--fix', '--json'], root);
    expect(first.code, first.out).toBe(0);
    expect(await read(root, README)).toContain('- [Old](old.md) — A test note — superseded\r\n');
    const second = await run(['doctor', '--fix', '--json'], root);
    expect(second.json().data.fixed).toEqual([]);
  });
});
