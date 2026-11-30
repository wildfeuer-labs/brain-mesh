import { typesOf } from '../../types/brain-types.js';
import type { WorkspaceModel } from '../../workspace/load.js';
import { finding, type Finding } from '../finding.js';
import { wsPath } from '../layout.js';

/** Problems of a brain's `types/` folder: invalid definitions, orphan templates and `types/` on schema 1. */
export function typeChecks(ws: WorkspaceModel): Finding[] {
  return ws.brains.flatMap((b) =>
    typesOf(b).problems.map((p) => finding(p.code, { brain: b.id, path: wsPath(b.dir, p.path), message: p.message })),
  );
}
