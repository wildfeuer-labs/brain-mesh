import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { stripLinksToConflicts } from '../../../src/generate/blocks.js';
import { linksToEdit, linksToFor, withLinksTo } from '../../../src/generate/links-to.js';
import { loadWorkspace, type WorkspaceModel } from '../../../src/workspace/load.js';
import { fullWorkspace, writeFiles } from '../../helpers/workspace.js';

const brain = (ws: WorkspaceModel, id: string) => ws.brains.find((b) => b.id === id)!;
const P = 'brains/brain-team-platform';

async function append(root: string, rel: string, text: string): Promise<void> {
  const file = join(root, ...rel.split('/'));
  await writeFile(file, (await readFile(file, 'utf8')) + text, 'utf8');
}

describe('linksToFor', () => {
  it('outgoing brains, sorted and unique', async () => {
    const root = await fullWorkspace();
    let ws = await loadWorkspace(root);
    expect(linksToFor(ws, brain(ws, 'brain-team-platform'))).toEqual(['brain-handbook']);
    expect(linksToFor(ws, brain(ws, 'personal'))).toEqual(['brain-team-platform']);
    await append(root, `${P}/notes/build-glossary.md`, '\n[a](../../brain-sre/x.md)\n[b](../../brain-handbook/index.md)\n');
    ws = await loadWorkspace(root);
    expect(linksToFor(ws, brain(ws, 'brain-team-platform'))).toEqual(['brain-handbook', 'brain-sre']);
  });

  it('ignores inbox, own brain and external links', async () => {
    const root = await fullWorkspace();
    await writeFiles(root, { 'brains/personal/inbox/x.md': '[a](../../brain-ideas/notes/first-idea.md)\n' });
    await append(root, `${P}/notes/build-glossary.md`, '\n[a](../index.md)\n[b](https://example.com/brains/x)\n[c](../../Not_A_Brain/x.md)\n');
    const ws = await loadWorkspace(root);
    expect(linksToFor(ws, brain(ws, 'personal'))).toEqual(['brain-team-platform']);
    expect(linksToFor(ws, brain(ws, 'brain-team-platform'))).toEqual(['brain-handbook']);
  });
});

describe('linksToFor: personal', () => {
  it("personal is never in a shared brain's links_to", async () => {
    const root = await fullWorkspace();
    await append(root, `${P}/notes/build-glossary.md`, '\n[a](../../personal/notes/x.md)\n');
    await append(root, 'brains/personal/notes/reading-list.md', '\n[b](../../brain-team-platform/index.md)\n');
    const ws = await loadWorkspace(root);
    expect(brain(ws, 'brain-team-platform').manifest?.type).toBe('shared');
    expect(linksToFor(ws, brain(ws, 'brain-team-platform'))).toEqual(['brain-handbook']);
    expect(linksToFor(ws, brain(ws, 'personal'))).toEqual(['brain-team-platform']);
  });
});

describe('linksToFor: relations', () => {
  const rel = (extra: string) => `---\ntype: note\nsummary: A test note\n${extra}updated: 2026-11-21\n---\n# Test\n`;
  async function setup(schema: number, extra: string): Promise<{ ws: WorkspaceModel }> {
    const root = await fullWorkspace();
    const file = join(root, ...`${P}/brain.yaml`.split('/'));
    await writeFile(file, (await readFile(file, 'utf8')).replace('schema: 1', `schema: ${schema}`), 'utf8');
    await writeFiles(root, { [`${P}/notes/pasta.md`]: rel(extra) });
    return { ws: await loadWorkspace(root) };
  }

  it('a single-string relation counts on schema 3', async () => {
    // The fixture brain already links to brain-handbook in its text; brain-sre only appears through the relation.
    const { ws } = await setup(3, 'applies_to: ../../brain-sre/areas/x/y.md\n');
    expect(linksToFor(ws, brain(ws, 'brain-team-platform'))).toEqual(['brain-handbook', 'brain-sre']);
  });

  it('a list of relations lists each brain, sorted', async () => {
    const { ws } = await setup(3, 'depends_on: [../../brain-sre/x.md, ../../brain-handbook/y.md]\n');
    expect(linksToFor(ws, brain(ws, 'brain-team-platform'))).toEqual(['brain-handbook', 'brain-sre']);
  });

  it('a relation into personal is not listed', async () => {
    const { ws } = await setup(3, 'part_of: [../../personal/notes/x.md]\n');
    expect(linksToFor(ws, brain(ws, 'brain-team-platform'))).toEqual(['brain-handbook']);
  });

  it('schema 2 ignores frontmatter relations', async () => {
    const { ws } = await setup(2, 'depends_on: [../../brain-sre/x.md]\n');
    expect(linksToFor(ws, brain(ws, 'brain-team-platform'))).toEqual(['brain-handbook']);
  });
});

describe('linksToEdit', () => {
  it('a quoted key is reported, not duplicated', () => {
    expect(linksToEdit('"links_to": [a]\nid: x\n', ['a', 'b'])).toEqual({ ok: false });
  });

  it('a blank line inside the sequence is reported', () => {
    expect(linksToEdit('links_to:\n  - a\n\n  - b\nid: x\n', ['c'])).toEqual({ ok: false });
  });

  it('a document end marker is reported', () => {
    expect(linksToEdit('id: x\n...\n', ['a'])).toEqual({ ok: false });
  });

  it('plain edits pass', () => {
    const cases: [string, string[]][] = [
      ['# c\nid: a # the id\nname: A\n', ['b', 'c']],
      ['id: a\nlinks_to: [x]   # generated\nname: A\n', ['x', 'y']],
      ['id: a\nlinks_to:  # generated\n  - x\nname: A\n', ['y']],
      ['id: a\nlinks_to: [x]\nname: A\n', []],
      ['id: a\nname: A\n', []],
    ];
    for (const [text, ids] of cases) expect(linksToEdit(text, ids)).toEqual({ ok: true, text: withLinksTo(text, ids) });
  });
});

describe('a healed links_to conflict', () => {
  it('is rewritten in place', () => {
    const text = 'id: x\n<<<<<<< HEAD\nlinks_to: [a]\n=======\nlinks_to: [b]\n>>>>>>> y\nname: n\n';
    expect(linksToEdit(stripLinksToConflicts(text), ['a', 'b'])).toEqual({ ok: true, text: 'id: x\nlinks_to: [a, b]\nname: n\n' });
  });
});

describe('withLinksTo', () => {
  const input = '# yaml-language-server: $schema=x\nid: a # the id\nname: A\n';

  it('keeps comments', () => {
    const out = withLinksTo(input, ['b', 'c']);
    expect(out.startsWith(input)).toBe(true);
    expect(out.trimEnd().split('\n').pop()).toMatch(/^links_to: \[/);
    expect(parse(out).links_to).toEqual(['b', 'c']);
    expect(withLinksTo(out, [])).toBe(input);
  });

  it('keeps the comment on the links_to line', () => {
    expect(withLinksTo('id: a\nlinks_to: [x]   # generated by doctor from outgoing links\nname: A\n', ['x', 'y'])).toBe(
      'id: a\nlinks_to: [x, y]   # generated by doctor from outgoing links\nname: A\n',
    );
    expect(withLinksTo('id: a\nlinks_to:  # generated\n  - x\nname: A\n', ['y'])).toBe('id: a\nlinks_to: [y]  # generated\nname: A\n');
  });

  it('updates in place', () => {
    const out = withLinksTo('id: a\nlinks_to: [x]\nname: A\n', ['y']);
    expect(out.split('\n')[1]).toMatch(/^links_to: \[ ?y ?\]$/);
    expect(out.split('\n')[2]).toBe('name: A');
  });

  it('no change when equal', () => {
    const once = withLinksTo(input, ['b']);
    expect(withLinksTo(once, ['b'])).toBe(once);
  });
});
