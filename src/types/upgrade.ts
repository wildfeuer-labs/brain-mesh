import { parseDocument } from 'yaml';
import { CliError, ErrorCode } from '../output.js';
import { typesReadmeText } from '../render/brain.js';
import type { BrainModel } from '../workspace/load.js';
import { BUILTIN_TYPES, type BuiltinType } from './builtin.js';
import { parseDefinition } from './definition.js';

type Table = Readonly<Record<number, readonly BuiltinType[]>>;

export type BrainUpgradePlan = { ok: true; from: number; writes: Map<string, string | null> } | { ok: false; collisions: string[] };

/** The built-ins of the newest table not above `schema`. */
function tableFor(schema: number, builtins: Table): readonly BuiltinType[] {
  const known = Object.keys(builtins).map(Number).filter((n) => n <= schema);
  return known.length === 0 ? [] : (builtins[Math.max(...known)] ?? []);
}

/** Replaces the first top-level `schema: <n>` line, keeping line endings and everything else. */
export function withSchema(manifestText: string, n: number): string {
  const re = /^schema:[ \t]*\d+/m;
  if (!re.test(manifestText)) throw new CliError(ErrorCode.Internal, 'brain.yaml has no top-level schema line');
  return manifestText.replace(re, `schema: ${n}`);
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
  const before = tableFor(from, builtins);
  const after = tableFor(to, builtins);
  for (const type of after) {
    const path = `types/${type.name}.yaml`;
    const text = b.typeFiles.get(path);
    if (text === undefined) continue;
    const old = before.find((t) => t.name === type.name);
    const def = parseDefinition(text, { extension: old !== undefined });
    if (!def.ok) continue;
    const drop: string[] = [];
    for (const [name, declared] of def.fields) {
      const core = type.fields[name];
      if (core === undefined || old?.fields[name] !== undefined) continue;
      if (declared.kind === core.kind && (core.kind !== 'enum' || sameValues(declared.values, core.values))) drop.push(name);
      else collisions.push(`${path}: ${name} is now a core field of kind ${core.kind}`);
    }
    if (drop.length === 0) continue;
    const doc = parseDocument(text.replace(/^﻿/, ''));
    for (const name of drop) doc.deleteIn(['fields', name]);
    const left = doc.getIn(['fields']);
    const empty = left === undefined || left === null || (typeof left === 'object' && 'items' in left && (left as { items: unknown[] }).items.length === 0);
    writes.set(path, empty && doc.get('description') === undefined ? null : doc.toString());
  }
  if (collisions.length > 0) return { ok: false, collisions };

  writes.set('brain.yaml', withSchema(b.manifestText ?? '', to));
  if (from < 2 && to >= 2 && !b.files.includes('types/README.md')) writes.set('types/README.md', typesReadmeText());
  return { ok: true, from, writes };
}
