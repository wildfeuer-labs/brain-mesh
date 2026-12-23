import { CliError, ErrorCode, type Warning } from '../output.js';
import type { WorkspaceModel } from '../workspace/load.js';
import { notCloned } from '../workspace/select.js';

/** The brains an answer may lack because they weren't loaded. `ids` are the brains asked for; `selectBrains` warns for those. */
export function workspaceGaps(ws: WorkspaceModel, ids?: readonly string[]): Warning[] {
  const out = ids === undefined ? ws.missing.map(notCloned) : [];
  if (ws.meshError !== null) {
    out.push({ code: 'W_MESH_INVALID', message: `mesh.yaml is invalid (${ws.meshError}), so only the personal brain was read; the answer may be incomplete` });
  }
  return out;
}

/** The brains outside `ids` that aren't cloned. `search` finds nothing in them either way, but their notes may supersede a hit. */
export function successorGaps(ws: WorkspaceModel, ids: readonly string[]): Warning[] {
  return ws.missing
    .filter((id) => !ids.includes(id))
    .map((id) => ({ code: 'W_BRAIN_MISSING', message: `brain ${id} is not cloned in this workspace; a note it supersedes may look current` }));
}

/** Runs `fn`; a note or brain that isn't found may be in one that an invalid `mesh.yaml` keeps out. */
export function withMeshHint<T>(ws: WorkspaceModel, fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    const notFound = err instanceof CliError && (err.code === ErrorCode.NoteNotFound || err.code === ErrorCode.UnknownBrain);
    if (!notFound || ws.meshError === null) throw err;
    throw new CliError(err.code, `${err.message}; mesh.yaml is invalid, so only the personal brain is loaded`, err.exitCode);
  }
}
