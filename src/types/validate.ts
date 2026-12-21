import { isIsoDate } from '../schemas/note.js';
import type { FieldSpec, NoteType } from './model.js';

export interface FieldProblem {
  code: 'field-missing' | 'field-invalid';
  field: string;
  message: string;
}

const isScalar = (v: unknown): v is string | number | boolean => ['string', 'number', 'boolean'].includes(typeof v);

const isExternal = (v: string): boolean => /^[a-z][a-z0-9+.-]*:/i.test(v) || v.startsWith('//');

const isMdPath = (v: unknown): boolean => typeof v === 'string' && !isExternal(v) && v.split('#')[0]!.endsWith('.md');

/** What is wrong with `value` for `spec`, or null. Kind `any` accepts everything. */
function wrong(spec: FieldSpec, value: unknown): string | null {
  switch (spec.kind) {
    case 'any':
      return null;
    case 'string':
    case 'link':
      return typeof value === 'string' ? null : `must be a string`;
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? null : 'must be a number';
    case 'boolean':
      return typeof value === 'boolean' ? null : 'must be true or false';
    case 'date':
      return typeof value === 'string' && isIsoDate(value) ? null : 'must be a date as YYYY-MM-DD';
    case 'list':
      return Array.isArray(value) && value.every((v) => typeof v === 'string') ? null : 'must be a list of strings';
    case 'links':
      return (typeof value === 'string' ? [value] : Array.isArray(value) ? value : [null]).every(isMdPath) ? null : 'must be a relative path to a .md note or a list of them';
    case 'enum':
      // Definition values are strings (Decision 9); YAML may parse `1` or `true` as a number or boolean.
      return isScalar(value) && (spec.values ?? []).includes(String(value)) ? null : `must be one of: ${(spec.values ?? []).join(', ')}`;
  }
}

/** Checks a note's frontmatter against the fields its type declares. Undeclared keys are not looked at. */
export function checkFields(fm: Record<string, unknown>, t: NoteType): FieldProblem[] {
  const out: FieldProblem[] = [];
  for (const [field, spec] of t.fields) {
    const value = fm[field];
    // An empty list counts as absent for `links`.
    if (value === undefined || value === null || (spec.kind === 'links' && Array.isArray(value) && value.length === 0)) {
      if (spec.required) out.push({ code: 'field-missing', field, message: `${field} is required for type ${t.name}` });
      continue;
    }
    const why = wrong(spec, value);
    if (why !== null) out.push({ code: 'field-invalid', field, message: `${field} ${why}` });
  }
  return out;
}

/** The paths in the note's `link` and `links` fields, which doctor checks like links in the text. */
export function linkFields(fm: Record<string, unknown>, t: NoteType): { field: string; value: string }[] {
  const out: { field: string; value: string }[] = [];
  for (const [field, spec] of t.fields) {
    const value = fm[field];
    if (spec.kind === 'link' && typeof value === 'string') out.push({ field, value });
    else if (spec.kind === 'links') {
      for (const v of typeof value === 'string' ? [value] : Array.isArray(value) ? value : []) if (typeof v === 'string') out.push({ field, value: v });
    }
  }
  return out;
}
