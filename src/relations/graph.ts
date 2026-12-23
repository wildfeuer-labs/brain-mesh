import { withoutGenerated } from '../brain/generated.js';
import { searchable } from '../brain/searchable.js';
import { placeOf, wsPath } from '../doctor/layout.js';
import { noteType, typesOf } from '../types/brain-types.js';
import { linkFields } from '../types/validate.js';
import type { BrainModel, NoteModel, WorkspaceModel } from '../workspace/load.js';
import { resolveTarget, type ResolvedTarget } from '../workspace/targets.js';

export interface RelationEdge {
  /** Workspace-relative POSIX paths. */
  from: string;
  to: string;
  /** The field name, or `BODY_LINK`. */
  rel: string;
  fromBrain: string;
  toBrain: string;
  /** False when the target's brain isn't mounted. */
  mounted: boolean;
}

/** The `rel` of a link in a note's text. */
export const BODY_LINK = 'link';

export interface RelationGraph {
  /** Sorted by `from`, then `rel`, then `to`. */
  edges: readonly RelationEdge[];
  outgoing(path: string): readonly RelationEdge[];
  /** The backlinks, sorted by `from`, then `rel`. */
  incoming(path: string): readonly RelationEdge[];
}

export const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function group(edges: readonly RelationEdge[], end: 'from' | 'to'): Map<string, RelationEdge[]> {
  const map = new Map<string, RelationEdge[]>();
  for (const edge of edges) {
    const list = map.get(edge[end]);
    if (list === undefined) map.set(edge[end], [edge]);
    else list.push(edge);
  }
  return map;
}

/** The targets of the links and link definitions in the note's text that lead to a markdown file. */
function bodyTargets(ws: WorkspaceModel, b: BrainModel, note: NoteModel, from: string): ResolvedTarget[] {
  // Generated lists link every note of an area, so only links outside the generated blocks count.
  const lines = withoutGenerated(note.text).split('\n');
  return note.links
    .filter((link) => !link.image && lines[link.line - 1]?.trim() !== '')
    .map((link) => resolveTarget(ws, b, from, link.url))
    .filter((target) => 'brain' in target && target.path.endsWith('.md'));
}

/**
 * The `link` and `links` fields of every note as a graph, and with `bodyLinks` the links in the text of the
 * notes `search` reads (the workspace must be loaded with `parseLinks`). Broken and shared → personal targets are no edges.
 */
export function relationGraph(ws: WorkspaceModel, o: { bodyLinks?: boolean } = {}): RelationGraph {
  // Keyed by the JSON of the triple, which no characters in a path or field name can make collide.
  const byKey = new Map<string, RelationEdge>();
  const add = (b: BrainModel, from: string, rel: string, target: ResolvedTarget) => {
    if (target.kind !== 'ok' && target.kind !== 'unmounted') return;
    const { path: to, brain: toBrain } = target;
    byKey.set(JSON.stringify([from, rel, to]), { from, to, rel, fromBrain: b.id, toBrain, mounted: target.kind === 'ok' });
  };
  for (const b of ws.brains) {
    const types = typesOf(b).types;
    for (const note of b.notes) {
      const from = wsPath(b.dir, note.path);
      if (o.bodyLinks && searchable(note.path)) for (const target of bodyTargets(ws, b, note, from)) add(b, from, BODY_LINK, target);
      if (placeOf(note.path).kind === 'ignored') continue;
      const type = noteType(types, note);
      if (type === undefined || note.frontmatter === null) continue;
      for (const { field: rel, value } of linkFields(note.frontmatter, type)) add(b, from, rel, resolveTarget(ws, b, from, value));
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
