import { isMap, parseDocument, type Pair, type YAMLMap } from 'yaml';
import { withEol } from '../generate/blocks.js';
import { CliError, ErrorCode } from '../output.js';
import { typesReadmeText } from '../render/brain.js';
import type { BrainModel } from '../workspace/load.js';
import { BUILTIN_TYPES, RELATION_FIELDS, tableFor, type BuiltinType } from './builtin.js';
import { parseDefinition } from './definition.js';
import type { FieldSpec, NoteType } from './model.js';
import { checkFields } from './validate.js';

type Table = Readonly<Record<number, readonly BuiltinType[]>>;

export type BrainUpgradePlan = { ok: true; from: number; writes: Map<string, string | null> } | { ok: false; collisions: string[]; parseErrors: string[] };

/** Replaces the first top-level `schema: <n>` line, keeping line endings and everything else. */
export function withSchema(manifestText: string, n: number): string {
  const re = /^schema:[ \t]*\d+/m;
  if (!re.test(manifestText)) throw new CliError(ErrorCode.Internal, 'brain.yaml has no top-level schema line');
  return manifestText.replace(re, `schema: ${n}`);
}

/**
 * Removes the fields `names` from a type definition's `fields:` map, keeping every other byte (BOM, line endings,
 * comments, formatting): each dropped field's lines, with the comment lines directly above it, are cut out of the text.
 * A field map left empty loses its `fields:` line. A flow-style map (`fields: {…}`) is re-serialised instead, with the
 * BOM and an all-CRLF file's line endings put back. `empty` is true when no field is left.
 */
export function dropFields(text: string, names: readonly string[]): { text: string; empty: boolean } {
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
  const body = text.slice(bom.length);
  const doc = parseDocument(body);
  const fields = doc.get('fields', true);
  if (!isMap(fields)) return { text, empty: true };
  const map = fields as YAMLMap;
  const keyOf = (p: Pair) => (p.key as { value?: unknown } | null)?.value;
  const left = map.items.filter((p) => !names.includes(String(keyOf(p)))).length;
  if (map.flow) {
    for (const name of names) doc.deleteIn(['fields', name]);
    if (left === 0 && doc.get('description') !== undefined) doc.delete('fields');
    return { text: bom + withEol(doc.toString(), body), empty: left === 0 };
  }
  const lineStart = (at: number) => body.lastIndexOf('\n', at - 1) + 1;
  const lineEnd = (at: number) => (at > 0 && body[at - 1] === '\n' ? at : body.indexOf('\n', at) === -1 ? body.length : body.indexOf('\n', at) + 1);
  const range = (n: unknown) => (n as { range?: [number, number, number] } | null)?.range;
  const cuts: [number, number][] = [];
  const fieldsKey = range((isMap(doc.contents) ? doc.contents.items.find((p) => keyOf(p) === 'fields') : undefined)?.key)!;
  let prevEnd = lineEnd(fieldsKey[2]);
  const items = map.items;
  for (let i = 0; i < items.length; i++) {
    const p = items[i]!;
    const keyRange = range(p.key)!;
    // The value's own end ([1]); the node end ([2]) runs on into the next line's indentation.
    let end = lineEnd((range(p.value) ?? keyRange)[1]);
    // Comment lines indented deeper than the key belong to this field; never past the next key.
    const indent = keyRange[0] - lineStart(keyRange[0]);
    const nextKey = items[i + 1] === undefined ? body.length : lineStart(range(items[i + 1]!.key)![0]);
    while (end < nextKey) {
      const line = body.slice(end, lineEnd(end + 1));
      const depth = line.length - line.trimStart().length;
      if (!line.trimStart().startsWith('#') || depth <= indent) break;
      end = lineEnd(end + 1);
    }
    end = Math.min(end, nextKey);
    if (names.includes(String(keyOf(p)))) {
      let start = lineStart(keyRange[0]);
      while (start > prevEnd && body.slice(lineStart(start - 1), start).trim().startsWith('#')) start = lineStart(start - 1);
      cuts.push([start, end]);
    }
    prevEnd = end;
  }
  if (left === 0) {
    cuts.unshift([lineStart(fieldsKey[0]), lineEnd(fieldsKey[2])]);
  }
  let out = body;
  for (const [a, b] of [...cuts].sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + out.slice(b);
  return { text: bom + out, empty: left === 0 };
}

const sameValues = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * What upgrading `b` to schema `to` changes, brain-relative path → new text (`null` deletes). A
 * field a type extension declares that the new schema's core now declares with the same kind is
 * dropped from the extension (comments kept; an extension left without fields is deleted). With
 * another kind it is a collision and nothing is planned.
 */
export function planBrainUpgrade(b: BrainModel, to: number, builtins: Table = BUILTIN_TYPES): BrainUpgradePlan {
  const from = b.manifest?.schema ?? 1;
  const writes = new Map<string, string | null>();
  if (from >= to) return { ok: true, from, writes };

  const collisions: string[] = [];
  const parseErrors: string[] = [];
  const before = tableFor(from, builtins);
  const after = tableFor(to, builtins);
  for (const type of after) {
    const path = `types/${type.name}.yaml`;
    const text = b.typeFiles.get(path);
    if (text === undefined) continue;
    const old = before.find((t) => t.name === type.name);
    const def = parseDefinition(text, { extension: old !== undefined });
    if (!def.ok) {
      parseErrors.push(`${path}: ${def.message}`);
      continue;
    }
    const drop: string[] = [];
    for (const [name, declared] of def.fields) {
      const core = type.fields[name];
      if (core === undefined || old?.fields[name] !== undefined) continue;
      const linkToLinks = declared.kind === 'link' && core.kind === 'links';
      if (linkToLinks || (declared.kind === core.kind && (core.kind !== 'enum' || sameValues(declared.values, core.values)))) drop.push(name);
      else collisions.push(`${path}: ${name} is now a core field of kind ${core.kind}`);
    }
    if (drop.length === 0) continue;
    const { text: next, empty } = dropFields(text, drop);
    writes.set(path, empty && parseDocument(next.replace(/^\uFEFF/, '')).get('description') === undefined ? null : next);
  }
  // From schema 3 every custom type gets the core relations: a declared one is dropped when it is a link, else it collides.
  if (to >= 3) {
    const builtinPaths = new Set(after.map((t) => `types/${t.name}.yaml`));
    for (const [path, text] of b.typeFiles) {
      if (builtinPaths.has(path)) continue;
      const def = parseDefinition(text, { extension: false });
      if (!def.ok) {
        parseErrors.push(`${path}: ${def.message}`);
        continue;
      }
      const drop: string[] = [];
      for (const [name, declared] of def.fields) {
        if (!RELATION_FIELDS.includes(name)) continue;
        if (declared.kind === 'link' || declared.kind === 'links') drop.push(name);
        else collisions.push(`${path}: ${name} is now a core relation of kind links`);
      }
      if (drop.length > 0) writes.set(path, dropFields(text, drop).text);
    }
  }
  if (collisions.length > 0 || parseErrors.length > 0) return { ok: false, collisions, parseErrors };

  writes.set('brain.yaml', withSchema(b.manifestText ?? '', to));
  if (from < 2 && to >= 2 && !b.files.includes('types/README.md')) writes.set('types/README.md', typesReadmeText());
  return { ok: true, from, writes };
}

const byString = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The notes a move to schema 3 would turn invalid: those of a type that gets the core relations (note, decision, howto
 * and the brain's custom types; not person or a structural type) with a relation key whose value is not a relative
 * link to a .md note or a list of them. Undeclared on schema 2, such a key was ignored; on 3 doctor reports it. Only the
 * shape is checked; a target that does not exist is an ordinary broken link to fix afterwards. Sorted by path, then field.
 */
export function relationProblemsAfterUpgrade(b: BrainModel, to: number): { path: string; field: string }[] {
  const from = b.manifest?.schema ?? 1;
  if (from >= 3 || to < 3) return [];
  const fields = new Map<string, FieldSpec>(RELATION_FIELDS.map((f) => [f, { kind: 'links', required: false }]));
  const knowledge = tableFor(3).filter((t) => !t.structural && t.name !== 'person').map((t) => t.name);
  const builtin = new Set(tableFor(3).map((t) => t.name));
  const custom = [...b.typeFiles.keys()].map((p) => /^types\/([^/]+)\.yaml$/.exec(p)?.[1]).filter((n): n is string => n !== undefined && !builtin.has(n));
  const out: { path: string; field: string }[] = [];
  for (const n of b.notes) {
    const type = n.frontmatter?.type;
    if (n.frontmatter === null || typeof type !== 'string' || !(knowledge.includes(type) || custom.includes(type))) continue;
    const t: NoteType = { name: type, origin: 'custom', structural: false, description: '', home: '', fields, template: null };
    for (const p of checkFields(n.frontmatter, t)) out.push({ path: n.path, field: p.field });
  }
  return out.sort((x, y) => byString(x.path, y.path) || byString(x.field, y.field));
}
