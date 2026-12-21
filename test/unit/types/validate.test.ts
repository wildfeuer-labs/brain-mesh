import { describe, expect, it } from 'vitest';
import type { FieldSpec, NoteType } from '../../../src/types/model.js';
import { checkFields, linkFields } from '../../../src/types/validate.js';

function type(fields: Record<string, FieldSpec>): NoteType {
  return { name: 'recipe', origin: 'custom', structural: false, description: 'x', home: 'an area or `notes/`', fields: new Map(Object.entries(fields)), template: null };
}
const one = (spec: FieldSpec, value: unknown) => checkFields({ f: value }, type({ f: spec }));

describe('checkFields', () => {
  it('number rejects a string', () => {
    expect(one({ kind: 'number', required: false }, '4')).toMatchObject([{ code: 'field-invalid', field: 'f' }]);
    expect(one({ kind: 'number', required: false }, 4)).toEqual([]);
  });

  it('boolean rejects "yes"', () => {
    expect(one({ kind: 'boolean', required: false }, 'yes')).toMatchObject([{ code: 'field-invalid', field: 'f' }]);
    expect(one({ kind: 'boolean', required: false }, true)).toEqual([]);
  });

  it('date rejects 2026-02-30 and accepts a real date string', () => {
    expect(one({ kind: 'date', required: false }, '2026-02-30')).toMatchObject([{ code: 'field-invalid', field: 'f' }]);
    expect(one({ kind: 'date', required: false }, '2026-02-28')).toEqual([]);
  });

  it('list rejects [1] and "a"', () => {
    expect(one({ kind: 'list', required: false }, [1])).toMatchObject([{ code: 'field-invalid' }]);
    expect(one({ kind: 'list', required: false }, 'a')).toMatchObject([{ code: 'field-invalid' }]);
    expect(one({ kind: 'list', required: false }, ['a', 'b'])).toEqual([]);
  });

  it('enum accepts a listed value and rejects another, naming the allowed ones', () => {
    const spec: FieldSpec = { kind: 'enum', required: false, values: ['italian', 'japanese'] };
    expect(one(spec, 'italian')).toEqual([]);
    const [f] = one(spec, 'french');
    expect(f).toMatchObject({ code: 'field-invalid', field: 'f' });
    expect(f!.message).toContain('italian, japanese');
  });

  it('enum compares scalars by their string form (YAML numbers and booleans)', () => {
    const nums: FieldSpec = { kind: 'enum', required: false, values: ['1', '2'] };
    expect(one(nums, 1)).toEqual([]);
    expect(one(nums, '2')).toEqual([]);
    expect(one(nums, 3)).toMatchObject([{ code: 'field-invalid', field: 'f' }]);
    expect(one(nums, [1])).toMatchObject([{ code: 'field-invalid' }]);
    expect(one(nums, { a: 1 })).toMatchObject([{ code: 'field-invalid' }]);
    expect(one({ kind: 'enum', required: false, values: ['true', 'false'] }, true)).toEqual([]);
  });

  it('string and link accept a string only', () => {
    expect(one({ kind: 'string', required: false }, 'x')).toEqual([]);
    expect(one({ kind: 'string', required: false }, 3)).toMatchObject([{ code: 'field-invalid' }]);
    expect(one({ kind: 'link', required: false }, 3)).toMatchObject([{ code: 'field-invalid' }]);
  });

  it('any accepts a string and a list', () => {
    expect(one({ kind: 'any', required: false }, 'a')).toEqual([]);
    expect(one({ kind: 'any', required: false }, ['a'])).toEqual([]);
  });

  it('a missing required field is field-missing, naming the field', () => {
    expect(checkFields({}, type({ servings: { kind: 'number', required: true } }))).toMatchObject([{ code: 'field-missing', field: 'servings' }]);
    expect(checkFields({}, type({ servings: { kind: 'any', required: true } }))).toMatchObject([{ code: 'field-missing', field: 'servings' }]);
    expect(checkFields({}, type({ servings: { kind: 'number', required: false } }))).toEqual([]);
  });

  it('a key nobody declared gives nothing', () => {
    expect(checkFields({ extra: 1 }, type({}))).toEqual([]);
  });
});

describe('links kind', () => {
  const rel = type({ rel: { kind: 'links', required: false } });
  const bad = 'rel must be a relative path to a .md note or a list of them';

  it.each([['a.md'], [['a.md', '../b/c.md#part']], [null], [[]]])('accepts %j', (v) => {
    expect(checkFields({ rel: v }, rel)).toEqual([]);
  });

  it.each([['a.txt'], [['a.md', 3]], [{ x: 1 }], ['[[a]]'], ['https://x.org/a.md'], [['a.md', 'mailto:x@y.org#a.md']], ['//host/a.md']])('rejects %j', (v) => {
    expect(checkFields({ rel: v }, rel)).toEqual([{ code: 'field-invalid', field: 'rel', message: bad }]);
  });

  it('an empty list counts as absent: missing when required', () => {
    const req = type({ rel: { kind: 'links', required: true } });
    expect(checkFields({ rel: [] }, req)).toMatchObject([{ code: 'field-missing', field: 'rel' }]);
    expect(checkFields({ rel: ['a.md'] }, req)).toEqual([]);
  });

  it('linkFields gives one entry per path', () => {
    expect(linkFields({ rel: 'a.md' }, rel)).toEqual([{ field: 'rel', value: 'a.md' }]);
    expect(linkFields({ rel: ['a.md', 'b.md'] }, rel)).toEqual([{ field: 'rel', value: 'a.md' }, { field: 'rel', value: 'b.md' }]);
  });

  it('a link field still accepts any string', () => {
    expect(one({ kind: 'link', required: false }, 'a.txt')).toEqual([]);
  });
});

describe('linkFields', () => {
  it('returns the string values of link fields only', () => {
    const t = type({ a: { kind: 'link', required: false }, b: { kind: 'string', required: false }, c: { kind: 'link', required: false }, d: { kind: 'link', required: false } });
    expect(linkFields({ a: '../x.md', b: 'y.md', c: 3 }, t)).toEqual([{ field: 'a', value: '../x.md' }]);
  });
});
