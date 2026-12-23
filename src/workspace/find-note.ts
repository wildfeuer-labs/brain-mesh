import { realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { wsPath } from '../doctor/layout.js';
import { CliError, ErrorCode, ExitCode } from '../output.js';
import { compare } from '../relations/graph.js';
import type { WorkspaceModel } from './load.js';

/** `path` with links resolved and in the case on disk; unchanged when it doesn't exist. */
function real(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

/**
 * The workspace-relative path of the loaded note that `arg` names: a path from `cwd`, or else from the
 * workspace root, which is the form `search` prints.
 */
export function findNote(ws: WorkspaceModel, cwd: string, arg: string): string {
  const root = real(ws.root);
  const inRoot = (path: string) => relative(root, path).split(sep).join('/');
  // The folders may be spelled in another case or through a link; the argument keeps its case, to be checked.
  const asked = [real(cwd), root].map((base) => {
    const path = resolve(base, arg);
    const rel = inRoot(path);
    // Outside the root as written (or on another drive): it may still lead in through a link.
    return rel.startsWith('../') || isAbsolute(rel) ? inRoot(real(path)) : rel;
  });
  const notes = ws.brains.flatMap((b) => b.notes.map((note) => wsPath(b.dir, note.path))).sort(compare);
  const found = asked.find((path) => notes.includes(path));
  if (found !== undefined) return found;
  const near = asked.map((path) => notes.find((note) => note.toLowerCase() === path.toLowerCase())).find((note) => note !== undefined);
  const hint = near === undefined ? '' : `; did you mean ${near}?`;
  throw new CliError(ErrorCode.NoteNotFound, `no note at ${arg}${hint}`, ExitCode.Failure);
}
