import { parse } from 'yaml';
import { z } from 'zod';
import type { FieldKind } from './model.js';

const Scalar = z.union([z.string(), z.number(), z.boolean()]);

const FieldDef = z.strictObject({
  kind: z.enum(['string', 'number', 'boolean', 'date', 'list', 'enum', 'link', 'links']).optional(),
  required: z.boolean().optional(),
  /** YAML reads `[1, 2]` as numbers; values are compared as strings (Decision 9). */
  values: z.array(Scalar).min(1).optional(),
});

const Definition = z.strictObject({
  description: z.string().trim().min(1).optional(),
  fields: z.record(z.string().min(1), FieldDef).optional(),
});

export type ParsedDefinition =
  | { ok: true; description?: string; fields: [string, { kind?: FieldKind; required?: boolean; values?: string[] }][] }
  | { ok: false; message: string };

/** Parses a `types/<name>.yaml`: an extension (no description) or a custom type (description required). */
export function parseDefinition(text: string, o: { extension: boolean }): ParsedDefinition {
  let raw: unknown;
  try {
    raw = parse(text.replace(/^\uFEFF/, ''));
  } catch (e) {
    return { ok: false, message: `not valid YAML: ${(e as Error).message.split('\n')[0]}` };
  }
  const parsed = Definition.safeParse(raw ?? {});
  if (!parsed.success) {
    const i = parsed.error.issues[0]!;
    const where = i.path.length > 0 ? `${i.path.join('.')}: ` : '';
    if (i.path.length === 3 && i.path[0] === 'fields' && i.path[2] === 'kind') {
      const given = String((raw as { fields?: Record<string, { kind?: unknown }> }).fields?.[String(i.path[1])]?.kind);
      return { ok: false, message: `${where}unknown kind ${given}; use string, number, boolean, date, list, enum, link or links` };
    }
    return { ok: false, message: `${where}${i.message}` };
  }
  const def = parsed.data;
  if (o.extension && def.description !== undefined) return { ok: false, message: 'a type extension cannot have a description; only a custom type does' };
  if (!o.extension && def.description === undefined) return { ok: false, message: 'a custom type needs a description' };
  const fields: [string, { kind?: FieldKind; required?: boolean; values?: string[] }][] = [];
  for (const [name, f] of Object.entries(def.fields ?? {})) {
    if (f.kind === 'enum' && f.values === undefined) return { ok: false, message: `field ${name}: kind enum needs values` };
    if (f.kind !== 'enum' && f.values !== undefined) return { ok: false, message: `field ${name}: values are only allowed with kind enum` };
    const out: { kind?: FieldKind; required?: boolean; values?: string[] } = {};
    if (f.kind !== undefined) out.kind = f.kind;
    if (f.required !== undefined) out.required = f.required;
    if (f.values !== undefined) out.values = f.values.map(String);
    fields.push([name, out]);
  }
  const result: ParsedDefinition = { ok: true, fields };
  if (def.description !== undefined) result.description = def.description;
  return result;
}
