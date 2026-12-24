import { describe, expect, it } from 'vitest';
import type { RelatedEntry } from '../../../src/relations/related.js';
import { createWorkspace } from '../../../src/workspace/create.js';
import { run } from '../../helpers/cli.js';
import { tempDir, writeTree } from '../../helpers/fixtures.js';

const DIR = 'brains/personal/notes';
const path = (name: string) => `${DIR}/${name}.md`;

/** A workspace whose personal brain has these notes, each with the given relations to other notes. */
async function workspace(notes: Record<string, Record<string, string[]>>): Promise<string> {
  const root = await tempDir('bm follow ');
  await createWorkspace(root, { user: 'octo-user', pin: '0.4.2' });
  await writeTree(root, Object.fromEntries(Object.entries(notes).map(([name, relations]) => {
    const fields = Object.entries(relations).map(([rel, to]) => `${rel}: [${to.map((t) => `${t}.md`).join(', ')}]\n`).join('');
    return [path(name), `---\ntype: decision\nsummary: ${name}\nupdated: 2026-12-01\n${fields}---\n# ${name}\n`];
  })));
  return root;
}

async function related(root: string, name: string, ...args: string[]): Promise<RelatedEntry[]> {
  return (await run(['related', path(name), ...args, '--json'], root)).json().data.related as RelatedEntry[];
}

/** `[newer, older]` for each `supersedes` entry, read as the ask skill says. */
const replacements = (entries: RelatedEntry[]) =>
  entries.filter((e) => e.rel === 'supersedes').map((e) => (e.direction === 'in' ? [e.path, e.via] : [e.via, e.path]) as [string, string]);

/** The ask skill's rule: the notes that replace the hit, directly or through others, and that no entry says is replaced. */
async function current(root: string, hit: string): Promise<string[]> {
  const pairs = replacements(await related(root, hit, '--rel', 'supersedes', '--depth', '3'));
  const newer = new Set<string>();
  const add = (of: string): void => {
    for (const [n, o] of pairs) if (o === of && !newer.has(n)) {
      newer.add(n);
      add(n);
    }
  };
  add(path(hit));
  return [...newer].filter((n) => !pairs.some(([, o]) => o === n)).sort();
}

describe("the ask skill's rules on what related returns", () => {
  it('a chain ends at its newest note', async () => {
    const root = await workspace({ old: {}, mid: { supersedes: ['old'] }, end: { supersedes: ['mid'] } });
    expect(await current(root, 'old')).toEqual([path('end')]);
  });

  it('a note that replaces the whole history is the current one', async () => {
    const root = await workspace({ old: {}, mid: { supersedes: ['old'] }, end: { supersedes: ['mid', 'old'] } });
    expect(await current(root, 'old')).toEqual([path('end')]);
  });

  it('two successors are both left, and a successor of another note is not', async () => {
    const root = await workspace({ old: {}, other: {}, a: { supersedes: ['old'] }, b: { supersedes: ['old', 'other'] }, c: { supersedes: ['other'] } });
    expect(await current(root, 'old')).toEqual([path('a'), path('b')]);
  });

  it('a circle leaves none, for two notes and for three', async () => {
    const root = await workspace({ a: { supersedes: ['b'] }, b: { supersedes: ['a'] }, x: { supersedes: ['y'] }, y: { supersedes: ['z'] }, z: { supersedes: ['x'] } });
    expect(await current(root, 'a')).toEqual([]);
    expect(await current(root, 'x')).toEqual([]);
  });

  it('two hops show which affected note was replaced, and what depended on an older version', async () => {
    const root = await workspace({
      'pools-old': {},
      pools: { supersedes: ['pools-old'], part_of: ['hub'] },
      hub: {},
      hist: { depends_on: ['pools'] },
      now: { supersedes: ['hist'], depends_on: ['pools'] },
      late: { depends_on: ['pools-old'] },
      unrelated: { depends_on: ['hub'] },
    });
    const entries = await related(root, 'pools', '--depth', '2');
    const dependents = entries.filter((e) => e.direction === 'in' && e.rel === 'depends_on').map((e) => [e.path, e.via]);
    expect(dependents.sort()).toEqual([
      [path('hist'), path('pools')],
      [path('late'), path('pools-old')],
      [path('now'), path('pools')],
      [path('unrelated'), path('hub')],
    ]);
    expect(replacements(entries)).toContainEqual([path('now'), path('hist')]);
  });
});
