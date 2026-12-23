import { placeOf, wsPath } from '../doctor/layout.js';
import { noteType, typesOf } from '../types/brain-types.js';
import { linkFields } from '../types/validate.js';
import type { WorkspaceModel } from '../workspace/load.js';
import { resolveTarget } from '../workspace/targets.js';

export interface RelationEdge {
  /** Workspace-relative POSIX paths. */
  from: string;
  to: string;
  /** The field name. */
  rel: string;
  fromBrain: string;
  toBrain: string;
  /** False when the target's brain isn't mounted. */
  mounted: boolean;
}

export interface RelationGraph {
  /** Sorted by `from`, then `rel`, then `to`. */
  edges: readonly RelationEdge[];
  outgoing(path: string): readonly RelationEdge[];
  /** The backlinks, sorted by `from`, then `rel`. */
  incoming(path: string): readonly RelationEdge[];
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function group(edges: readonly RelationEdge[], end: 'from' | 'to'): Map<string, RelationEdge[]> {
  const map = new Map<string, RelationEdge[]>();
  for (const edge of edges) {
    const list = map.get(edge[end]);
    if (list === undefined) map.set(edge[end], [edge]);
    else list.push(edge);
  }
  return map;
}

/** The `link` and `links` fields of every note as a graph. Broken and shared → personal targets are no edges. */
export function relationGraph(ws: WorkspaceModel): RelationGraph {
  // Keyed by the JSON of the triple, which no characters in a path or field name can make collide.
  const byKey = new Map<string, RelationEdge>();
  for (const b of ws.brains) {
    const types = typesOf(b).types;
    for (const note of b.notes) {
      if (placeOf(note.path).kind === 'ignored') continue;
      const type = noteType(types, note);
      if (type === undefined || note.frontmatter === null) continue;
      const from = wsPath(b.dir, note.path);
      for (const { field: rel, value } of linkFields(note.frontmatter, type)) {
        const target = resolveTarget(ws, b, from, value);
        if (target.kind !== 'ok' && target.kind !== 'unmounted') continue;
        const { path: to, brain: toBrain } = target;
        byKey.set(JSON.stringify([from, rel, to]), { from, to, rel, fromBrain: b.id, toBrain, mounted: target.kind === 'ok' });
      }
    }
  }
  const edges = [...byKey.values()].sort((a, b) => compare(a.from, b.from) || compare(a.rel, b.rel) || compare(a.to, b.to));
  const out = group(edges, 'from');
  const back = group(edges, 'to');
  return {
    edges,
    outgoing: (path) => out.get(path) ?? [],
    incoming: (path) => back.get(path) ?? [],
  };
}
