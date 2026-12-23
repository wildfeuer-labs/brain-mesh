import type { FieldSpec } from './model.js';

/** Frontmatter keys every note has (spec 5.3); a type definition can never declare them, except to require an optional one. */
export const BASE_FIELDS: readonly string[] = ['type', 'summary', 'updated', 'maps', 'project', 'sources', 'owner'];

/** The base fields every note must have. */
export const REQUIRED_BASE_FIELDS: readonly string[] = ['type', 'summary', 'updated'];

/** The core relations of every knowledge type from schema 3 (spec 5.10), in the order AGENTS.md lists them. */
export const RELATION_FIELDS: readonly string[] = ['supersedes', 'depends_on', 'applies_to', 'part_of'];

/** Whether a brain on this schema has the core relations; false without a readable schema. */
export function hasRelations(schema: number | undefined): boolean {
  return schema !== undefined && schema >= 3;
}

export interface BuiltinType {
  name: string;
  structural: boolean;
  /** Whether a brain may extend the type with a `types/<name>.yaml`. */
  extendable: 'yes' | 'personal-only' | 'no';
  description: string;
  home: string;
  fields: Record<string, FieldSpec>;
}

const optional = (kind: FieldSpec['kind']): FieldSpec => ({ kind, required: false });

const SCHEMA_1: readonly BuiltinType[] = [
  { name: 'note', structural: false, extendable: 'yes', description: 'A piece of knowledge: a fact, an explanation or an idea.', home: 'an area or `notes/`', fields: {} },
  { name: 'decision', structural: false, extendable: 'yes', description: 'A decision that was made, with its reasons and the options set aside.', home: 'an area or `notes/`', fields: {} },
  { name: 'howto', structural: false, extendable: 'yes', description: 'Steps to get something done.', home: 'an area or `notes/`', fields: {} },
  {
    name: 'person',
    structural: false,
    extendable: 'personal-only',
    description: 'Who someone is and what they are responsible for.',
    home: 'an area or `notes/`',
    // Real person notes hold a string in some of these and a list in others, so the core says `any`.
    fields: { name: optional('any'), role: optional('any'), team: optional('any'), responsibilities: optional('any'), contact: optional('any') },
  },
  { name: 'area', structural: true, extendable: 'no', description: 'The README of an area: what it covers and its key notes.', home: '`areas/<area>/README.md`', fields: {} },
  { name: 'map', structural: true, extendable: 'no', description: 'A MOC for a topic that cuts across areas.', home: '`maps/`', fields: {} },
  { name: 'project', structural: true, extendable: 'no', description: 'A MOC for one finite piece of work.', home: '`projects/`', fields: {} },
  { name: 'source', structural: true, extendable: 'no', description: 'A book, talk, article or kept capture.', home: '`sources/`', fields: {} },
];

const relations = (): Record<string, FieldSpec> => Object.fromEntries(RELATION_FIELDS.map((f) => [f, optional('links')]));

/** Schema 3: note, decision and howto gain the core relations. */
const SCHEMA_3: readonly BuiltinType[] = SCHEMA_1.map((b) => (['note', 'decision', 'howto'].includes(b.name) ? { ...b, fields: { ...b.fields, ...relations() } } : { ...b, fields: { ...b.fields } }));

/**
 * Built-in types per brain schema version. They are frozen: any change, even a new optional
 * field, ships as a new schema version with its own array (a copy, edited).
 */
export const BUILTIN_TYPES: Readonly<Record<number, readonly BuiltinType[]>> = {
  1: SCHEMA_1,
  2: SCHEMA_1,
  3: SCHEMA_3,
};

/** The built-ins of the newest table not above `schema`; none when every table is newer. */
export function tableFor(schema: number, builtins: Readonly<Record<number, readonly BuiltinType[]>> = BUILTIN_TYPES): readonly BuiltinType[] {
  const known = Object.keys(builtins).map(Number).filter((n) => n <= schema);
  return known.length === 0 ? [] : (builtins[Math.max(...known)] ?? []);
}
