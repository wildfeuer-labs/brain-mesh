import { describe, expect, it } from 'vitest';
import { SUPPORTED_SCHEMA } from '../../../src/schemas/brain.js';
import { BUILTIN_TYPES, hasRelations } from '../../../src/types/builtin.js';
import { resolveTypes } from '../../../src/types/resolve.js';

const RECIPE = [
  'description: "A cooking recipe: what you need and how to make it."',
  'fields:',
  '  servings:    { kind: number, required: true }',
  '  ingredients: { kind: list,   required: true }',
  '  cuisine:     { kind: enum, values: [italian, japanese, german, other] }',
  '  source_url:  { kind: string }',
  '',
].join('\n');

const HOWTO = ['fields:', '  estimated_time: { kind: string }', '  owner:          { required: true }', ''].join('\n');

type In = { schema?: number; brainType?: 'personal' | 'shared'; files?: Record<string, string>; entries?: string[] };
function resolve(i: In = {}) {
  const files = i.files ?? {};
  return resolveTypes({
    schema: i.schema ?? 2,
    brainType: i.brainType ?? 'shared',
    typeFiles: new Map(Object.entries(files)),
    typesEntries: i.entries ?? Object.keys(files),
  });
}

describe('resolveTypes', () => {
  it('SUPPORTED_SCHEMA is 3', () => expect(SUPPORTED_SCHEMA).toBe(3));

  it('an unreadable definition does not orphan its template', () => {
    const set = resolve({ files: {}, entries: ['types/recipe.md', 'types/recipe.yaml'] });
    expect(set.problems.map((p) => p.code)).not.toContain('type-template-orphan');
  });

  it('schema 1 and 2 give the same built-ins', () => {
    const one = resolve({ schema: 1 });
    const two = resolve({ schema: 2 });
    expect(one.types).toEqual(two.types);
    expect(two.knowledge).toEqual(['decision', 'howto', 'note', 'person']);
    expect(two.problems).toEqual([]);
    expect(two.types.get('area')?.structural).toBe(true);
    expect(two.types.get('person')?.fields.get('responsibilities')).toEqual({ kind: 'any', required: false });
    expect(two.types.get('note')?.template).toEqual({ kind: 'core', path: '.mesh/templates/notes/note.md' });
    expect(two.types.get('area')?.template).toEqual({ kind: 'core', path: '.mesh/templates/notes/area.md' });
  });

  it('a custom type merges with the base', () => {
    const r = resolve({ files: { 'types/recipe.yaml': RECIPE } });
    expect(r.problems).toEqual([]);
    const t = r.types.get('recipe');
    expect(t).toMatchObject({ name: 'recipe', origin: 'custom', structural: false, home: 'an area or `notes/`', template: null });
    expect(t?.description).toBe('A cooking recipe: what you need and how to make it.');
    expect([...(t?.fields ?? [])]).toEqual([
      ['servings', { kind: 'number', required: true }],
      ['ingredients', { kind: 'list', required: true }],
      ['cuisine', { kind: 'enum', required: false, values: ['italian', 'japanese', 'german', 'other'] }],
      ['source_url', { kind: 'string', required: false }],
    ]);
    expect(r.knowledge).toEqual(['decision', 'howto', 'note', 'person', 'recipe']);
  });

  it('a custom type picks up its brain template', () => {
    const r = resolve({ files: { 'types/recipe.yaml': RECIPE }, entries: ['types/recipe.yaml', 'types/recipe.md'] });
    expect(r.types.get('recipe')?.template).toEqual({ kind: 'brain', path: 'types/recipe.md' });
    expect(r.problems).toEqual([]);
  });

  it('an extension adds fields and requires a base field', () => {
    const r = resolve({ files: { 'types/howto.yaml': HOWTO } });
    expect(r.problems).toEqual([]);
    const t = r.types.get('howto');
    expect(t?.origin).toBe('extended');
    expect(t?.fields.get('estimated_time')).toEqual({ kind: 'string', required: false });
    expect(t?.fields.get('owner')).toEqual({ kind: 'any', required: true });
    expect(t?.template).toEqual({ kind: 'core', path: '.mesh/templates/notes/howto.md' });
    const o = resolve({ files: { 'types/howto.yaml': HOWTO }, entries: ['types/howto.yaml', 'types/howto.md'] });
    expect(o.types.get('howto')?.template).toEqual({ kind: 'brain', path: 'types/howto.md' });
  });

  it('an extension may require a field of the built-in type', () => {
    const r = resolve({ brainType: 'personal', files: { 'types/person.yaml': 'fields:\n  role: { required: true }\n  pronouns: { kind: string }\n' } });
    expect(r.problems).toEqual([]);
    expect(r.types.get('person')?.fields.get('role')).toEqual({ kind: 'any', required: true });
    expect(r.types.get('person')?.fields.get('pronouns')).toEqual({ kind: 'string', required: false });
  });

  it('built-in template override without an extension', () => {
    const r = resolve({ entries: ['types/howto.md'] });
    expect(r.problems).toEqual([]);
    expect(r.types.get('howto')).toMatchObject({ origin: 'builtin', template: { kind: 'brain', path: 'types/howto.md' } });
  });

  const invalid: [string, In, string][] = [
    ['custom type without description', { files: { 'types/recipe.yaml': 'fields:\n  a: { kind: string }\n' } }, 'description'],
    ['description in an extension', { files: { 'types/howto.yaml': 'description: x\n' } }, 'description'],
    ['structural type', { files: { 'types/area.yaml': 'fields:\n  a: { kind: string }\n' } }, 'area'],
    ['person in a shared brain', { files: { 'types/person.yaml': 'fields:\n  a: { kind: string }\n' } }, 'person'],
    ['name not kebab-case', { files: { 'types/Recipe.yaml': RECIPE } }, 'kebab'],
    ['custom type declaring summary', { files: { 'types/recipe.yaml': 'description: x\nfields:\n  summary: { kind: string }\n' } }, 'summary'],
    ['optional-making of a required field', { files: { 'types/howto.yaml': 'fields:\n  summary: { required: false }\n' } }, 'summary'],
    ['kind on a base field', { files: { 'types/howto.yaml': 'fields:\n  owner: { kind: string }\n' } }, 'owner'],
    ['kind change on a core field', { brainType: 'personal', files: { 'types/person.yaml': 'fields:\n  role: { kind: number }\n' } }, 'role'],
    ['kind any', { files: { 'types/recipe.yaml': 'description: x\nfields:\n  a: { kind: any }\n' } }, 'any'],
    ['enum without values', { files: { 'types/recipe.yaml': 'description: x\nfields:\n  a: { kind: enum }\n' } }, 'values'],
    ['values without enum', { files: { 'types/recipe.yaml': 'description: x\nfields:\n  a: { kind: string, values: [a] }\n' } }, 'values'],
    ['unparseable YAML', { files: { 'types/recipe.yaml': 'description: [unclosed\n' } }, 'YAML'],
    ['subfolder', { entries: ['types/sub/x.yaml'] }, 'types/sub/x.yaml'],
    ['stray file', { entries: ['types/notes.txt'] }, 'types/notes.txt'],
  ];
  it.each(invalid)('invalid: %s', (_n, i, reason) => {
    const r = resolve(i);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]!.code).toBe('type-definition-invalid');
    expect(r.problems[0]!.message).toContain(reason);
    // The invalid file never defines a type.
    expect([...r.types.keys()].sort()).toEqual(['area', 'decision', 'howto', 'map', 'note', 'person', 'project', 'source']);
  });

  it('kind links needs brain schema 3', () => {
    const files = { 'types/recipe.yaml': 'description: x\nfields:\n  x: { kind: links }\n' };
    const r = resolve({ schema: 2, files });
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]!.code).toBe('type-definition-invalid');
    expect(r.problems[0]!.message).toContain('field x: kind links needs brain schema 3');
    expect([...r.types.keys()]).not.toContain('recipe');
  });

  it('kind links resolves on schema 3', () => {
    const files = { 'types/recipe.yaml': 'description: x\nfields:\n  x: { kind: links }\n' };
    const r = resolve({ schema: 3, files });
    expect(r.problems).toEqual([]);
    expect(r.types.get('recipe')?.fields.get('x')).toEqual({ kind: 'links', required: false });
  });

  it('person.yaml is fine in the personal brain', () => {
    const r = resolve({ brainType: 'personal', files: { 'types/person.yaml': 'fields:\n  a: { kind: string }\n' } });
    expect(r.problems).toEqual([]);
    expect(r.types.get('person')?.origin).toBe('extended');
  });

  it('a structural type keeps the core template', () => {
    const r = resolve({ entries: ['types/area.md'] });
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatchObject({ code: 'type-definition-invalid', path: 'types/area.md' });
    expect(r.problems[0]!.message).toContain('core');
    expect(r.types.get('area')?.template).toEqual({ kind: 'core', path: '.mesh/templates/notes/area.md' });
  });

  it('an invalid file does not stop the others', () => {
    const r = resolve({ files: { 'types/bad.yaml': 'nope: 1\n', 'types/recipe.yaml': RECIPE } });
    expect(r.problems).toHaveLength(1);
    expect(r.types.has('recipe')).toBe(true);
    expect(r.types.has('bad')).toBe(false);
  });

  it('orphan template', () => {
    const r = resolve({ entries: ['types/foo.md'] });
    expect(r.problems).toEqual([{ code: 'type-template-orphan', path: 'types/foo.md', message: expect.stringContaining('types/foo.yaml') }]);
    expect(resolve({ entries: ['types/README.md'] }).problems).toEqual([]);
  });

  it('schema 1 with types/', () => {
    const r = resolve({ schema: 1, files: { 'types/recipe.yaml': RECIPE }, entries: ['types/recipe.yaml', 'types/README.md'] });
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatchObject({ code: 'types-schema-too-old', path: 'types' });
    expect(r.types.has('recipe')).toBe(false);
    expect(r.knowledge).toEqual(['decision', 'howto', 'note', 'person']);
  });

  it('enum values are strings', () => {
    const r = resolve({ files: { 'types/rating.yaml': 'description: x\nfields:\n  stars: { kind: enum, values: [1, 2] }\n' } });
    expect(r.types.get('rating')?.fields.get('stars')?.values).toEqual(['1', '2']);
  });

  it('CRLF and BOM', () => {
    const lf = resolve({ files: { 'types/recipe.yaml': RECIPE } });
    const crlf = resolve({ files: { 'types/recipe.yaml': `﻿${RECIPE.replace(/\n/g, '\r\n')}` } });
    expect(crlf.problems).toEqual([]);
    expect(crlf.types).toEqual(lf.types);
  });

  describe('schema 3 relations', () => {
    const REL = ['supersedes', 'depends_on', 'applies_to', 'part_of'];
    it('schema 3 adds relations to knowledge types', () => {
      const set = resolve({ schema: 3 });
      for (const n of ['note', 'decision', 'howto']) {
        expect([...set.types.get(n)!.fields]).toEqual(REL.map((r) => [r, { kind: 'links', required: false }]));
      }
      for (const n of ['area', 'map', 'project', 'source']) expect(set.types.get(n)!.fields.size).toBe(0);
      expect([...set.types.get('person')!.fields.keys()]).not.toContain('supersedes');
    });

    it('schema 1 and 2 built-ins are unchanged', () => {
      expect(BUILTIN_TYPES[1]).toBe(BUILTIN_TYPES[2]);
      for (const n of ['note', 'decision', 'howto']) expect(BUILTIN_TYPES[2]!.find((b) => b.name === n)!.fields).toEqual({});
    });

    it('custom types get the relations', () => {
      const set = resolve({ schema: 3, files: { 'types/recipe.yaml': RECIPE } });
      expect([...set.types.get('recipe')!.fields.keys()]).toEqual(['servings', 'ingredients', 'cuisine', 'source_url', ...REL]);
    });

    it('a custom type cannot declare a relation', () => {
      const r = resolve({ schema: 3, files: { 'types/recipe.yaml': 'description: x\nfields:\n  supersedes: { kind: links }\n' } });
      expect(r.problems[0]!.code).toBe('type-definition-invalid');
      expect(r.problems[0]!.message).toContain('field supersedes is a core relation of every knowledge type and cannot be declared by a custom type');
    });

    it('an extension can require a relation', () => {
      const ok = resolve({ schema: 3, files: { 'types/decision.yaml': 'fields:\n  supersedes: { required: true }\n' } });
      expect(ok.problems).toEqual([]);
      expect(ok.types.get('decision')!.fields.get('supersedes')).toEqual({ kind: 'links', required: true });
      const bad = resolve({ schema: 3, files: { 'types/decision.yaml': 'fields:\n  supersedes: { kind: links, required: true }\n' } });
      expect(bad.problems[0]!.code).toBe('type-definition-invalid');
      expect(bad.problems[0]!.message).toContain('field supersedes is a core relation; an extension can only set required: true on it, without a kind');
    });

    it('person keeps its own supersedes', () => {
      const r = resolve({ schema: 3, brainType: 'personal', files: { 'types/person.yaml': 'fields:\n  supersedes: { kind: link }\n' } });
      expect(r.problems).toEqual([]);
      expect(r.types.get('person')!.fields.get('supersedes')!.kind).toBe('link');
    });
  });
});

describe('hasRelations', () => {
  it.each([
    [undefined, false],
    [2, false],
    [3, true],
    [4, true],
  ])('schema %s', (schema, expected) => expect(hasRelations(schema)).toBe(expected));
});
