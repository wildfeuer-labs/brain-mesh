import { isDeepStrictEqual } from 'node:util';
import { isMap, isScalar, isSeq, parseDocument, type Scalar } from 'yaml';
import { parseFrontmatter, splitFrontmatter } from './frontmatter.js';

export interface FieldChange {
  field: string;
  from: string;
  to: string;
}

/** `value` in the style of `node`; null for a block scalar. Whether a plain value is valid is left to the parse afterwards. */
function inStyleOf(node: Scalar, value: string): string | null {
  switch (node.type) {
    case 'PLAIN':
      return value;
    case 'QUOTE_SINGLE':
      return `'${value.replaceAll("'", "''")}'`;
    case 'QUOTE_DOUBLE':
      // A JSON string is a valid double-quoted YAML scalar.
      return JSON.stringify(value);
    default:
      return null;
  }
}

/**
 * Replaces the value `from` of a frontmatter field, or of the items of a list field, with `to`, by
 * editing only the characters of those scalars: every other byte of the note stays as written.
 * All changes are matched against the values in `text`. Returns the whole note's new text, or null
 * when a value isn't there or when the result, parsed again, differs in anything but the intended
 * values (a block scalar, an alias, a value its plain style can't hold).
 */
export function replaceFieldValues(text: string, changes: readonly FieldChange[]): string | null {
  const split = splitFrontmatter(text);
  if (split.yaml === null) return null;
  const before = parseFrontmatter(split.yaml).data;
  const { contents } = parseDocument(split.yaml);
  if (before === null || !isMap(contents)) return null;

  const expected = { ...before };
  const edits: { start: number; end: number; value: string }[] = [];
  // The YAML starts after the opening fence, the text's first line (with a BOM, if any).
  const offset = text.indexOf('\n') + 1;
  for (const field of new Set(changes.map((c) => c.field))) {
    const renamed = new Map(changes.filter((c) => c.field === field).map((c) => [c.from, c.to]));
    const swap = (v: unknown): unknown => (typeof v === 'string' ? (renamed.get(v) ?? v) : v);
    const value = before[field];
    const values: unknown[] = Array.isArray(value) ? value : [value];
    if (![...renamed.keys()].every((from) => values.includes(from))) return null;
    expected[field] = Array.isArray(value) ? value.map(swap) : swap(value);

    const node = contents.items.find((pair) => isScalar(pair.key) && pair.key.value === field)?.value;
    for (const item of isSeq(node) ? node.items : [node]) {
      if (!isScalar(item) || typeof item.value !== 'string' || !item.range) continue;
      const to = renamed.get(item.value);
      const written = to === undefined ? null : inStyleOf(item, to);
      if (written !== null) edits.push({ start: offset + item.range[0], end: offset + item.range[1], value: written });
    }
  }

  // From the last to the first, so the earlier offsets stay valid.
  let next = text;
  for (const { start, end, value } of edits.sort((a, b) => b.start - a.start)) next = next.slice(0, start) + value + next.slice(end);

  // A scalar that was not edited (a block scalar, an alias) still has its old value here, so it refuses the edit too.
  const after = splitFrontmatter(next);
  if (after.yaml === null || after.body !== split.body) return null;
  return isDeepStrictEqual(parseFrontmatter(after.yaml).data, expected) ? next : null;
}
