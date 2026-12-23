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

/** Whether a value in the relation `field` of `type` gave no edge; `linkFields` leaves out what isn't text. */
function hasLostValue(ws: WorkspaceModel, b: BrainModel, note: NoteModel, type: NoteType, field: string): boolean {
  const value = note.frontmatter?.[field];
  const items: unknown[] = type.fields.get(field)?.kind === 'links' && Array.isArray(value) ? value : [value];
  const isRead = (item: unknown) => typeof item === 'string' && ['ok', 'unmounted'].includes(resolveTarget(ws, b, wsPath(b.dir, note.path), item).kind);
  return items.some((item) => !isEmpty(item) && !isRead(item));
}

/** Null when every relation in `note` was read; `counts` tells which relations matter. */
function unreadCause(ws: WorkspaceModel, b: BrainModel, note: NoteModel, counts: (rel: string) => boolean): Cause | null {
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
  const declared = (field: string) => ['link', 'links'].includes(type?.fields.get(field)?.kind ?? '');
  const undeclared = core.filter((field) => !isEmpty(fm[field]) && !declared(field));
  if (type === undefined) return undeclared.length > 0 ? 'broken' : null;
  if ([...type.fields.keys()].some((field) => counts(field) && declared(field) && hasLostValue(ws, b, note, type, field))) return 'broken';
  if (undeclared.length === 0) return null;
  return !hasRelations(b.manifest?.schema) && undeclared.every((field) => gainsRelation(type, field)) ? 'schema' : 'broken';
}

function upgradeAdvice(b: BrainModel): string {
  if (b.id === 'personal') return 'run brain-mesh upgrade';
  return `${b.mount?.mode === 'read' ? 'ask its owner to run' : 'run'} brain-mesh brain upgrade ${b.id}`;
}

/**
 * One warning for each of `brains` with relations that are written down but not in the relation graph, so an
 * incomplete answer doesn't look complete. `rel` limits it to that relation.
 */
export function unreadRelations(ws: WorkspaceModel, brains: readonly BrainModel[], rel?: string): Warning[] {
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
      const cause = unreadCause(ws, b, note, (field) => rel === undefined || field === rel);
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
