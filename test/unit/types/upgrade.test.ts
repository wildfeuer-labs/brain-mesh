import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { upgradeBrainOnDisk } from '../../../src/brain/upgrade.js';
import { parseNote } from '../../../src/brain/note.js';
import { ErrorCode } from '../../../src/output.js';
import { packageCore } from '../../../src/render/core.js';
import { BUILTIN_TYPES, type BuiltinType } from '../../../src/types/builtin.js';
import { dropFields, planBrainUpgrade, relationProblemsAfterUpgrade, withSchema } from '../../../src/types/upgrade.js';
import { runChecks } from '../../../src/doctor/run.js';
import { loadWorkspace } from '../../../src/workspace/load.js';
import { run } from '../../helpers/cli.js';
import { fullWorkspace, writeFiles } from '../../helpers/workspace.js';

const README = readFileSync(join(packageCore().templatesDir, 'brain', 'types-README.md'), 'utf8');

const brainOf = async (root: string, id: string) => (await loadWorkspace(root)).brains.find((b) => b.id === id)!;

/** Schema 3 where `howto` gains a field of the given kind. */
const withHowtoField = (kind: 'string' | 'number'): Record<number, readonly BuiltinType[]> => ({
  1: BUILTIN_TYPES[1]!,
  2: BUILTIN_TYPES[2]!,
  3: BUILTIN_TYPES[2]!.map((t) => (t.name === 'howto' ? { ...t, fields: { estimated_time: { kind, required: false } } } : t)),
});

const HOWTO_YAML = '# how long it takes\nfields:\n  estimated_time:\n    kind: string\n  # who runs it\n  owner_team:\n    kind: string\n';

describe('dropFields', () => {
  it('keeps BOM, CRLF and formatting', () =>
    expect(dropFields('\uFEFFname: x\r\nfields:\r\n  a:   {kind: text}   # c\r\n  owner: {kind: person}\r\n', ['owner'])).toEqual({
      text: '\uFEFFname: x\r\nfields:\r\n  a:   {kind: text}   # c\r\n',
      empty: false,
    }));

  it('drops a multi-line field and its comment line', () =>
    expect(dropFields('fields:\n  a:\n    kind: text\n  # the owner\n  owner:\n    kind: person\n    required: true\n  b:\n    kind: text\n', ['owner'])).toEqual({
      text: 'fields:\n  a:\n    kind: text\n  b:\n    kind: text\n',
      empty: false,
    }));

  it('empty fields with a description removes the fields key', () =>
    expect(dropFields('description: d\nfields:\n  owner: {kind: person}\n', ['owner'])).toEqual({ text: 'description: d\n', empty: true }));

  it('a trailing comment of the dropped field goes, the next field stays', () => {
    const t = 'fields:\n  a:\n    kind: string\n    # trailing\n  b: {kind: date}\n';
    expect(dropFields(t, ['a'])).toEqual({ text: 'fields:\n  b: {kind: date}\n', empty: false });
    expect(dropFields(t.replace(/\n/g, '\r\n'), ['a'])).toEqual({ text: 'fields:\r\n  b: {kind: date}\r\n', empty: false });
  });

  it('a dropped last field with a trailing comment keeps the next top-level key', () =>
    expect(dropFields('fields:\n  b: {kind: date}\n  a:\n    kind: string\n    # trailing\nhome: x\n', ['a'])).toEqual({
      text: 'fields:\n  b: {kind: date}\nhome: x\n',
      empty: false,
    }));

  it('a dropped block-map field before another block-map field keeps that key', () =>
    expect(dropFields('fields:\n  a:\n    kind: string\n    # trailing\n  b:\n    kind: date\n', ['a'])).toEqual({
      text: 'fields:\n  b:\n    kind: date\n',
      empty: false,
    }));

  it('flow-style fields fall back and keep BOM and CRLF', () => {
    const r = dropFields('\uFEFFfields: {owner: {kind: person}, a: {kind: text}}\r\n', ['owner']);
    expect(r.text.startsWith('\uFEFF')).toBe(true);
    expect(/(^|[^\r])\n/.test(r.text)).toBe(false);
    expect(parse(r.text.slice(1))).toEqual({ fields: { a: { kind: 'text' } } });
    expect(r.empty).toBe(false);
  });
});

describe('withSchema', () => {
  it('replaces only the schema line and keeps line endings', () => {
    expect(withSchema('id: a\r\nschema: 1\r\nowner: x\r\n', 2)).toBe('id: a\r\nschema: 2\r\nowner: x\r\n');
    expect(withSchema('# c\nschema: 1 # why\nlinks_to: [b]\n', 2)).toBe('# c\nschema: 2 # why\nlinks_to: [b]\n');
  });

  it('only a top-level line counts', () => {
    expect(() => withSchema('id: a\npolicies:\n  schema: 1\n', 2)).toThrow(/schema/);
  });

  it('throws when there is no schema line', () => {
    expect(() => withSchema('id: a\n', 2)).toThrow(expect.objectContaining({ code: ErrorCode.Internal }));
  });
});

describe('planBrainUpgrade', () => {
  it('1 to 2 writes brain.yaml (schema line only) and types/README.md', async () => {
    const root = await fullWorkspace();
    const b = await brainOf(root, 'brain-team-platform');
    const plan = planBrainUpgrade(b, 2);
    if (!plan.ok) throw new Error('collision');
    expect(plan.from).toBe(1);
    expect([...plan.writes.keys()].sort()).toEqual(['brain.yaml', 'types/README.md']);
    expect(plan.writes.get('types/README.md')).toBe(README);
    expect(plan.writes.get('brain.yaml')).toBe(b.manifestText!.replace(/^schema: 1$/m, 'schema: 2'));
    expect(plan.writes.get('brain.yaml')).not.toBe(b.manifestText);
  });

  it('a brain already on 2 has nothing to write', async () => {
    const root = await fullWorkspace();
    const b = await brainOf(root, 'brain-team-platform');
    b.manifest = { ...b.manifest!, schema: 2 };
    const plan = planBrainUpgrade(b, 2);
    expect(plan).toEqual({ ok: true, from: 2, writes: new Map() });
  });

  it('removes a field the core now declares with the same kind, keeping comments', async () => {
    const root = await fullWorkspace();
    const b = await brainOf(root, 'brain-team-platform');
    b.manifest = { ...b.manifest!, schema: 2 };
    b.typeFiles = new Map([['types/howto.yaml', HOWTO_YAML]]);
    const plan = planBrainUpgrade(b, 3, withHowtoField('string'));
    if (!plan.ok) throw new Error('collision');
    const text = plan.writes.get('types/howto.yaml')!;
    expect(text).not.toContain('estimated_time');
    expect(text).toContain('# who runs it');
    expect(text).toContain('owner_team');
    expect(plan.writes.get('brain.yaml')).toContain('schema: 3');
  });

  it('deletes the file when that was its only field', async () => {
    const root = await fullWorkspace();
    const b = await brainOf(root, 'brain-team-platform');
    b.manifest = { ...b.manifest!, schema: 2 };
    b.typeFiles = new Map([['types/howto.yaml', 'fields:\n  estimated_time:\n    kind: string\n']]);
    const plan = planBrainUpgrade(b, 3, withHowtoField('string'));
    if (!plan.ok) throw new Error('collision');
    expect(plan.writes.get('types/howto.yaml')).toBeNull();
    expect(plan.writes.has('types/howto.yaml')).toBe(true);
  });

  it('a field with another kind than the core is a collision', async () => {
    const root = await fullWorkspace();
    const b = await brainOf(root, 'brain-team-platform');
    b.manifest = { ...b.manifest!, schema: 2 };
    b.typeFiles = new Map([['types/howto.yaml', HOWTO_YAML]]);
    const plan = planBrainUpgrade(b, 3, withHowtoField('number'));
    expect(plan).toEqual({ ok: false, collisions: ['types/howto.yaml: estimated_time is now a core field of kind number'], parseErrors: [] });
  });

  it('an unparseable extension file fails the upgrade', async () => {
    const root = await fullWorkspace();
    const b = await brainOf(root, 'brain-team-platform');
    b.typeFiles = new Map([['types/howto.yaml', 'fields:\n  owner:\n    kind: bogus\n']]);
    const plan = planBrainUpgrade(b, 2);
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.parseErrors.length).toBe(1);
    expect(plan.parseErrors[0]).toMatch(/^types\/howto\.yaml: /);
    expect(plan.parseErrors[0]).toContain('bogus');
  });
});

describe('planBrainUpgrade, 2 to 3 relations', () => {
  const on2 = async (files: Record<string, string>, id = 'brain-team-platform') => {
    const b = await brainOf(await fullWorkspace(), id);
    b.manifest = { ...b.manifest!, schema: 2 };
    b.typeFiles = new Map(Object.entries(files));
    return b;
  };
  const writesOf = (b: Awaited<ReturnType<typeof on2>>) => {
    const plan = planBrainUpgrade(b, 3, BUILTIN_TYPES);
    if (!plan.ok) throw new Error([...plan.collisions, ...plan.parseErrors].join('; '));
    return plan.writes;
  };

  it('drops a link relation from a built-in extension and keeps other fields', async () => {
    const w = writesOf(await on2({ 'types/decision.yaml': 'fields:\n  supersedes:\n    kind: link\n  reviewed_by:\n    kind: string\n' }));
    const text = w.get('types/decision.yaml')!;
    expect(text).not.toContain('supersedes');
    expect(text).toContain('reviewed_by');
  });

  it('deletes an extension left empty', async () => {
    const w = writesOf(await on2({ 'types/decision.yaml': 'fields:\n  supersedes:\n    kind: links\n' }));
    expect(w.get('types/decision.yaml')).toBeNull();
  });

  it('a built-in relation with another kind is a collision', async () => {
    const plan = planBrainUpgrade(await on2({ 'types/decision.yaml': 'fields:\n  supersedes:\n    kind: string\n' }), 3);
    expect(plan).toEqual({ ok: false, collisions: ['types/decision.yaml: supersedes is now a core field of kind links'], parseErrors: [] });
  });

  it('drops a link relation from a custom type and keeps the file with its description', async () => {
    const w = writesOf(await on2({ 'types/runbook.yaml': 'description: A runbook.\nfields:\n  supersedes:\n    kind: link\n' }));
    const text = w.get('types/runbook.yaml')!;
    expect(text).toContain('description: A runbook.');
    expect(text).not.toContain('supersedes');
  });

  it('a custom relation with another kind is a collision', async () => {
    const plan = planBrainUpgrade(await on2({ 'types/runbook.yaml': 'description: A runbook.\nfields:\n  depends_on:\n    kind: list\n' }), 3);
    expect(plan).toEqual({ ok: false, collisions: ['types/runbook.yaml: depends_on is now a core relation of kind links'], parseErrors: [] });
  });

  it('an unparseable custom type definition fails the upgrade', async () => {
    const plan = planBrainUpgrade(await on2({ 'types/runbook.yaml': 'description: A runbook.\nfields:\n  depends_on: [unclosed\n' }), 3);
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.parseErrors.length).toBe(1);
    expect(plan.parseErrors[0]).toMatch(/^types\/runbook\.yaml: /);
    expect(plan.parseErrors[0]).toContain('not valid YAML');
  });

  it('person is not a custom type: a relation-named field stays', async () => {
    const w = writesOf(await on2({ 'types/person.yaml': 'fields:\n  supersedes:\n    kind: link\n' }));
    expect(w.has('types/person.yaml')).toBe(false);
  });

  it('upgrading leaves a note that uses the dropped relation byte-identical and valid', async () => {
    const root = await fullWorkspace();
    const dir = join(root, 'brains', 'brain-team-platform');
    const manifest = join(dir, 'brain.yaml');
    await writeFile(manifest, (await readFile(manifest, 'utf8')).replace(/^schema: 1$/m, 'schema: 2'), 'utf8');
    const note = '---\ntype: runbook\nsummary: Rolls out the thing\nupdated: 2026-11-21\nsupersedes: old.md\n---\n# Rollout\n';
    const old = '---\ntype: note\nsummary: The old way\nupdated: 2026-11-20\n---\n# Old\n';
    await writeFiles(root, {
      'brains/brain-team-platform/types/runbook.yaml': 'description: A runbook.\nfields:\n  supersedes:\n    kind: link\n',
      'brains/brain-team-platform/notes/rollout.md': note,
      'brains/brain-team-platform/notes/old.md': old,
    });
    await upgradeBrainOnDisk(root, 'brain-team-platform', 3, { write: true });
    expect(await readFile(join(dir, 'notes', 'rollout.md'), 'utf8')).toBe(note);
    expect(await readFile(join(dir, 'types', 'runbook.yaml'), 'utf8')).not.toContain('supersedes');
    const all = runChecks(await loadWorkspace(root), 'brain-team-platform');
    expect(all.filter((f) => JSON.stringify(f).includes('rollout.md'))).toEqual([]);
    expect(all.filter((f) => f.severity === 'error')).toEqual([]);
  });
});

describe('relationProblemsAfterUpgrade', () => {
  const fm = (type: string, extra: string) => `---\ntype: ${type}\nsummary: s\nupdated: 2026-11-21\n${extra}---\n# T\n`;
  const on = async (notes: Record<string, string>, schema = 2, typeFiles: Record<string, string> = {}) => {
    const b = await brainOf(await fullWorkspace(), 'brain-team-platform');
    b.manifest = { ...b.manifest!, schema };
    b.typeFiles = new Map(Object.entries(typeFiles));
    b.notes = Object.entries(notes).map(([path, text]) => ({ path, text, ...parseNote(text) }));
    return b;
  };

  it('accepts a .md path and a list of them', async () => {
    const b = await on({ 'notes/a.md': fm('note', 'supersedes: old.md\ndepends_on: [x.md, ../y.md#h]\n') });
    expect(relationProblemsAfterUpgrade(b, 3)).toEqual([]);
  });

  it('reports free text, a wikilink, a non-.md path and a number, sorted', async () => {
    const b = await on({
      'notes/b.md': fm('decision', 'part_of: Project X\nsupersedes: the old runbook\n'),
      'notes/a.md': fm('howto', 'depends_on: "[[x]]"\napplies_to: ../missing.txt\n'),
      'notes/c.md': fm('note', 'part_of: 3\n'),
    });
    expect(relationProblemsAfterUpgrade(b, 3)).toEqual([
      { path: 'notes/a.md', field: 'applies_to' },
      { path: 'notes/a.md', field: 'depends_on' },
      { path: 'notes/b.md', field: 'part_of' },
      { path: 'notes/b.md', field: 'supersedes' },
      { path: 'notes/c.md', field: 'part_of' },
    ]);
  });

  it('covers custom types but not person, structural types or notes without a type', async () => {
    const b = await on(
      {
        'notes/r.md': fm('runbook', 'part_of: Project X\n'),
        'notes/p.md': fm('person', 'part_of: Project X\n'),
        'projects/x.md': fm('project', 'part_of: Project X\n'),
        'notes/u.md': fm('unknown', 'part_of: Project X\n'),
        'notes/n.md': '# no frontmatter\n',
      },
      2,
      { 'types/runbook.yaml': 'description: A runbook.\n' },
    );
    expect(relationProblemsAfterUpgrade(b, 3)).toEqual([{ path: 'notes/r.md', field: 'part_of' }]);
  });

  it('is empty when the brain is already on 3, or the target is below 3', async () => {
    const b = await on({ 'notes/a.md': fm('note', 'part_of: Project X\n') }, 3);
    expect(relationProblemsAfterUpgrade(b, 3)).toEqual([]);
    const c = await on({ 'notes/a.md': fm('note', 'part_of: Project X\n') }, 1);
    expect(relationProblemsAfterUpgrade(c, 2)).toEqual([]);
    expect(relationProblemsAfterUpgrade(c, 3)).toEqual([{ path: 'notes/a.md', field: 'part_of' }]);
  });
});

describe('upgradeBrainOnDisk', () => {
  it('writes the manifest, README and types block, and doctor stays clean', async () => {
    const root = await fullWorkspace();
    const r = await upgradeBrainOnDisk(root, 'brain-team-platform', 2, { write: true });
    expect(r.from).toBe(1);
    expect(r.to).toBe(2);
    expect(r.files).toEqual(['.github/workflows/brain-mesh.yml', 'AGENTS.md', 'brain.yaml', 'types/README.md']);
    const dir = join(root, 'brains', 'brain-team-platform');
    expect(await readFile(join(dir, 'AGENTS.md'), 'utf8')).toContain('<!-- brain-mesh:types -->');
    expect(await readFile(join(dir, 'types', 'README.md'), 'utf8')).toBe(README);
    expect(await readFile(join(dir, 'brain.yaml'), 'utf8')).toMatch(/^schema: 2$/m);
    const d = await run(['doctor', 'brain-team-platform', '--json'], root);
    expect(d.json().data.findings.filter((f: { severity: string }) => f.severity === 'error')).toEqual([]);
  });

  it('a dry run lists the same files as the real run and writes nothing', async () => {
    const root = await fullWorkspace();
    const before = await readFile(join(root, 'brains', 'brain-team-platform', 'brain.yaml'), 'utf8');
    const dry = await upgradeBrainOnDisk(root, 'brain-team-platform', 2, { write: false });
    expect(await readFile(join(root, 'brains', 'brain-team-platform', 'brain.yaml'), 'utf8')).toBe(before);
    expect((await loadWorkspace(root)).paths.has('brains/brain-team-platform/types/README.md')).toBe(false);
    const real = await upgradeBrainOnDisk(root, 'brain-team-platform', 2, { write: true });
    expect(dry.files).toEqual(real.files);
  });

  it('is a no-op on a brain already on the target schema', async () => {
    const root = await fullWorkspace();
    await upgradeBrainOnDisk(root, 'brain-team-platform', 2, { write: true });
    expect(await upgradeBrainOnDisk(root, 'brain-team-platform', 2, { write: true })).toEqual({ from: 2, to: 2, files: [] });
  });

  it('a stale generated file on a brain already on the target schema is left to doctor --fix', async () => {
    const root = await fullWorkspace();
    await upgradeBrainOnDisk(root, 'brain-team-platform', 2, { write: true });
    const agents = join(root, 'brains', 'brain-team-platform', 'AGENTS.md');
    const stale = (await readFile(agents, 'utf8')).replace('<!-- brain-mesh:types -->', '<!-- brain-mesh:types -->\nstale line');
    await writeFile(agents, stale, 'utf8');
    const dry = await upgradeBrainOnDisk(root, 'brain-team-platform', 2, { write: false });
    const real = await upgradeBrainOnDisk(root, 'brain-team-platform', 2, { write: true });
    expect(dry).toEqual({ from: 2, to: 2, files: [] });
    expect(real).toEqual(dry);
    expect(await readFile(agents, 'utf8')).toBe(stale);
  });

  it('rejects an unknown brain, a missing manifest, a newer brain and a target above support', async () => {
    const root = await fullWorkspace();
    await expect(upgradeBrainOnDisk(root, 'nope', 2, { write: false })).rejects.toMatchObject({ code: ErrorCode.UnknownBrain });
    await writeFiles(root, { 'brains/brain-ideas/brain.yaml': 'not: a manifest\n' });
    await expect(upgradeBrainOnDisk(root, 'brain-ideas', 2, { write: false })).rejects.toMatchObject({ code: ErrorCode.NotABrain });
    await upgradeBrainOnDisk(root, 'brain-team-platform', 2, { write: true });
    await expect(upgradeBrainOnDisk(root, 'brain-team-platform', 1, { write: false })).rejects.toMatchObject({
      code: ErrorCode.Usage,
      message: 'brain brain-team-platform is on schema 2, newer than 1',
    });
    await expect(upgradeBrainOnDisk(root, 'brain-team-platform', 9, { write: false })).rejects.toMatchObject({
      code: ErrorCode.Usage,
      message: 'this core supports brain schema up to 3',
    });
  });
});
