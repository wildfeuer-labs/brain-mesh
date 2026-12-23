import { splitFrontmatter } from '../brain/frontmatter.js';
import { placeOf, wsPath } from '../doctor/layout.js';
import type { Warning } from '../output.js';
import { noteType, typesOf } from '../types/brain-types.js';
import { hasRelations, RELATION_FIELDS, tableFor } from '../types/builtin.js';
import type { NoteType } from '../types/model.js';
import type { BrainModel, NoteModel, WorkspaceModel } from '../workspace/load.js';
import { resolveTarget } from '../workspace/targets.js';

/** Why relations of a note were not read: `schema` when the brain only needs a newer schema. */
type Cause = 'schema' | 'broken';

const isEmpty = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '') || (Array.isArray(value) && value.every(isEmpty));

/** Whether notes of `type` have the relation `field` once the brain is on schema 3. */
const gainsRelation = (type: NoteType, field: string): boolean =>
  type.origin === 'custom' || tableFor(3).find((b) => b.name === type.name)?.fields[field] !== undefined;

/**
 * Whether a value in the relation `field` of `type` was lost. Every value of a `links` field must lead to a note;
 * a `link` field may also hold a URL, or a path to a folder or another file.
 */
function hasLostValue(ws: WorkspaceModel, b: BrainModel, note: NoteModel, type: NoteType, field: string): boolean {
  const value = note.frontmatter?.[field];
  const notesOnly = type.fields.get(field)?.kind === 'links';
  const items: unknown[] = notesOnly && Array.isArray(value) ? value : [value];
  const isRead = (item: unknown) => {
    if (typeof item !== 'string') return false;
    const target = resolveTarget(ws, b, wsPath(b.dir, note.path), item);
    if (target.kind === 'none') return !notesOnly;
    return (target.kind === 'ok' || target.kind === 'unmounted') && (!notesOnly || target.path.endsWith('.md'));
  };
  return items.some((item) => !isEmpty(item) && !isRead(item));
}

/** Whether the value of a `link` field leads to another note of this workspace. */
function leadsToOtherNote(ws: WorkspaceModel, b: BrainModel, note: NoteModel, value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const from = wsPath(b.dir, note.path);
  const target = resolveTarget(ws, b, from, value);
  return target.kind === 'ok' && target.path !== from && target.path.endsWith('.md');
}

/** Null when every relation in `note` was read; `counts` tells which relations matter, `coreOnly` as in `unreadRelations`. */
function unreadCause(ws: WorkspaceModel, b: BrainModel, note: NoteModel, counts: (rel: string) => boolean, coreOnly: boolean): Cause | null {
  const core = RELATION_FIELDS.filter(counts);
  if (note.frontmatterError !== null) {
    const { yaml, body } = splitFrontmatter(note.text);
    // Without a closing fence the whole file is frontmatter.
    const lines = (yaml ?? body).split('\n');
    return core.some((field) => lines.some((line) => line.startsWith(`${field}:`))) ? 'broken' : null;
  }
  const fm = note.frontmatter;
  if (fm === null) return null;
  const type = noteType(typesOf(b).types, note);
  // A field of another kind is no relation, even with the name of one (schema 2 allows that).
  const undeclared = core.filter((field) => !isEmpty(fm[field]) && !type?.fields.has(field));
  if (type === undefined) return undeclared.length > 0 ? 'broken' : null;
  const relations = [...type.fields].filter(([field, spec]) => counts(field) && (spec.kind === 'link' || spec.kind === 'links'));
  if (relations.some(([field]) => hasLostValue(ws, b, note, type, field))) return 'broken';
  const old = !hasRelations(b.manifest?.schema);
  if (undeclared.length === 0) {
    const ownLink = relations.some(([field]) => core.includes(field) && leadsToOtherNote(ws, b, note, fm[field]));
    return coreOnly && old && ownLink ? 'schema' : null;
  }
  return old && undeclared.every((field) => gainsRelation(type, field)) ? 'schema' : 'broken';
}

function upgradeAdvice(b: BrainModel): string {
  if (b.id === 'personal') return 'run brain-mesh upgrade';
  // `brain upgrade` only knows the mounts in mesh.yaml.
  if (b.mount === null) return `run brain-mesh doctor ${b.id}`;
  return `${b.mount.mode === 'read' ? 'ask its owner to run' : 'run'} brain-mesh brain upgrade ${b.id}`;
}

/**
 * One warning for each of `brains` with relations that are written down but not in the relation graph, so an
 * incomplete answer doesn't look complete. `rel` limits it to that relation. With `coreOnly`, a `link` field a type
 * declares under the name of a core relation is unread below schema 3: it is in the graph, but not as the core relation.
 */
export function unreadRelations(ws: WorkspaceModel, brains: readonly BrainModel[], rel?: string, { coreOnly = false }: { coreOnly?: boolean } = {}): Warning[] {
  const warnings: Warning[] = [];
  const add = (b: BrainModel, message: string) => warnings.push({ code: 'W_RELATIONS_UNREAD', message: `brain ${b.id}: ${message}` });
  for (const b of brains) {
    const doctor = `the answer may be incomplete, run brain-mesh doctor ${b.id}`;
    if (b.manifest === null) {
      const why = b.manifestText === null ? 'missing' : `invalid: ${b.manifestError}`;
      add(b, `brain.yaml is ${why}, so its relations were not read; ${doctor}`);
      continue;
    }
    const unread = b.notes.flatMap((note) => {
      if (placeOf(note.path).kind === 'ignored') return [];
      const cause = unreadCause(ws, b, note, (field) => rel === undefined || field === rel, coreOnly);
      return cause === null ? [] : [{ path: wsPath(b.dir, note.path), cause }];
    });
    // The notes of a brain are sorted by path.
    const first = unread[0];
    if (first === undefined) continue;
    const what = `relations of ${unread.length} note${unread.length === 1 ? '' : 's'} were not read (first: ${first.path})`;
    // Doctor doesn't report an old schema as an error, so name the way out.
    if (unread.every(({ cause }) => cause === 'schema')) {
      add(b, `${what}, because the brain is on schema ${b.manifest.schema} and relations need schema 3; the answer may be incomplete, ${upgradeAdvice(b)}`);
    } else add(b, `${what}; ${doctor}`);
  }
  return warnings;
}
