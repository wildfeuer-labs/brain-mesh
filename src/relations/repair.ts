import { posix } from 'node:path';
import { replaceFieldValues, type FieldChange } from '../brain/frontmatter-edit.js';
import { notesByStem } from '../brain/stems.js';
import { placeOf, wsPath } from '../doctor/layout.js';
import { SUPPORTED_SCHEMA } from '../schemas/brain.js';
import { noteType, typesOf } from '../types/brain-types.js';
import { linkFields } from '../types/validate.js';
import { isWritableBrain, type BrainModel, type WorkspaceModel } from '../workspace/load.js';
import { brainFoldersOf, resolveTarget } from '../workspace/targets.js';

/** The edit of one note whose `link` or `links` fields point to notes that were moved. */
export interface LinkRepair {
  brain: string;
  /** Workspace-relative POSIX path. */
  path: string;
  current: string;
  next: string;
  /** Unique by field and `from`; every occurrence in the field is edited. */
  changes: FieldChange[];
}

/** The folders a link target's note can have been in. */
const NOTE_FOLDERS: ReadonlySet<string> = new Set(['areas', 'notes', 'maps', 'projects', 'sources']);

/**
 * Whether the brain-relative `path` looks like it was meant for this brain. A cross-brain link of a
 * note that moved to another depth can resolve inside its own brain, e.g. to `brain-x/notes/a.md` or
 * `areas/brain-x/notes/a.md`; the note of that name here is an unrelated one. So no folder may be
 * another brain's id, not even when an area has that name too, and none after the first may be a
 * content folder: that is a path into a brain this workspace doesn't know. The folders on disk count
 * too, because an invalid `mesh.yaml` leaves their brains unloaded.
 */
function couldBeIn(ws: WorkspaceModel, b: BrainModel, path: string): boolean {
  const folders = path.split('/').slice(0, -1);
  const top = folders[0];
  if (top === undefined) return true;
  const lower = folders.map((f) => f.toLowerCase());
  const otherIds = [...ws.brains.map((x) => x.id), ...ws.missing, ...brainFoldersOf(ws).values()].filter((id) => id !== b.id);
  if (otherIds.some((id) => lower.includes(id.toLowerCase())) || lower.slice(1).some((f) => NOTE_FOLDERS.has(f))) return false;
  return NOTE_FOLDERS.has(top) || (!top.startsWith('.') && b.dirs.includes(`areas/${top}`));
}

/** Whether the brain-relative `path` is at or below a symbolic link. Links aren't followed, so a file there may well exist. */
function isLinked(b: BrainModel, path: string): boolean {
  const lower = `${path.toLowerCase()}/`;
  return b.symlinks.some((l) => lower.startsWith(`${l.toLowerCase()}/`));
}

/**
 * Whether another brain than `b` has a file at the brain-relative `path` (compared without case). The
 * note was then probably copied from there, and its target didn't move: the note of that name here is
 * an unrelated one.
 */
function isInOtherBrain(ws: WorkspaceModel, b: BrainModel, path: string): boolean {
  const lower = path.toLowerCase();
  return ws.brains.some((x) => x !== b && x.files.some((f) => f.toLowerCase() === lower));
}

const stemOf = (path: string) => posix.basename(path, '.md').toLowerCase();

/** The only note of `b` with the file stem of `path`. Files that could not be read and symbolic links count as further notes. */
function onlyNoteWithStem(b: BrainModel, path: string, byStem: Map<string, string[]>): string | null {
  const stem = stemOf(path);
  const [note, ...others] = byStem.get(stem) ?? [];
  if (note === undefined || others.length > 0) return null;
  const entries = [...b.files.filter((f) => f.endsWith('.md')), ...b.symlinks];
  return entries.some((p) => p !== note && stemOf(p) === stem && placeOf(p).kind !== 'ignored') ? null : note;
}

/** What to write instead of the broken target `url` of the note at `from`, or null when that isn't certain. */
function repairedUrl(ws: WorkspaceModel, b: BrainModel, from: string, url: string, stemsOf: (b: BrainModel) => Map<string, string[]>): string | null {
  const target = resolveTarget(ws, b, from, url);
  if (target.kind !== 'missing' || !target.path.endsWith('.md')) return null;
  const targetBrain = ws.brains.find((x) => x.id === target.brain);
  if (targetBrain === undefined) return null;
  const missing = target.path.slice(targetBrain.dir.length + 1);
  if (!couldBeIn(ws, targetBrain, missing) || isLinked(targetBrain, missing) || isInOtherBrain(ws, targetBrain, missing)) return null;
  const only = onlyNoteWithStem(targetBrain, missing, stemsOf(targetBrain));
  if (only === null) return null;
  const candidate = wsPath(targetBrain.dir, only);
  if (candidate === from) return null;

  const path = posix.relative(posix.dirname(from), candidate);
  const cut = url.search(/[#?]/);
  const suffix = cut === -1 ? '' : url.slice(cut);
  const leadsThere = (to: string) => {
    const t = resolveTarget(ws, b, from, to);
    return t.kind === 'ok' && t.path === candidate;
  };
  return [path + suffix, encodeURI(path) + suffix].find(leadsThere) ?? null;
}

/**
 * Plans the repair of every `link` and `links` value whose target was moved: the target is missing
 * and exactly one note of its brain has the file stem. Only for brains `--fix` may write. In any
 * doubt a value is left alone, which doesn't stop the others in its note.
 */
export function planLinkRepairs(ws: WorkspaceModel, brain?: string): LinkRepair[] {
  const out: LinkRepair[] = [];
  const stems = new Map<BrainModel, Map<string, string[]>>();
  const stemsOf = (b: BrainModel) => {
    let byStem = stems.get(b);
    if (byStem === undefined) stems.set(b, (byStem = notesByStem(b)));
    return byStem;
  };
  for (const b of ws.brains) {
    if (brain !== undefined && b.id !== brain) continue;
    if (!isWritableBrain(b) || b.manifest === null || b.manifest.schema > SUPPORTED_SCHEMA) continue;
    const types = typesOf(b).types;
    for (const note of b.notes) {
      // U+FFFD: the file probably wasn't valid UTF-8, so writing the text back would change other bytes.
      if (placeOf(note.path).kind === 'ignored' || note.text.includes('\uFFFD')) continue;
      const type = noteType(types, note);
      if (type === undefined || note.frontmatter === null) continue;
      const path = wsPath(b.dir, note.path);
      const changes: FieldChange[] = [];
      let next = note.text;
      for (const { field, value: from } of linkFields(note.frontmatter, type)) {
        if (changes.some((c) => c.field === field && c.from === from)) continue;
        const to = repairedUrl(ws, b, path, from, stemsOf);
        if (to === null) continue;
        const edited = replaceFieldValues(note.text, [...changes, { field, from, to }]);
        if (edited === null) continue;
        changes.push({ field, from, to });
        next = edited;
      }
      if (changes.length > 0) out.push({ brain: b.id, path, current: note.text, next, changes });
    }
  }
  return out.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));
}
