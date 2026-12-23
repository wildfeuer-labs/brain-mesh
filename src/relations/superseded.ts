import { hasRelations } from '../types/builtin.js';
import type { WorkspaceModel } from '../workspace/load.js';
import { relationGraph, type RelationGraph } from './graph.js';

/**
 * For each superseded note the notes that supersede it directly, as sorted workspace-relative paths.
 * Only notes of brains on schema 3 supersede. In a cycle every note is superseded.
 * A target need not be a loaded note. `graph` saves building it twice.
 */
export function supersededBy(ws: WorkspaceModel, graph: RelationGraph = relationGraph(ws)): ReadonlyMap<string, readonly string[]> {
  const sources = new Set(ws.brains.filter((b) => hasRelations(b.manifest?.schema)).map((b) => b.id));
  const map = new Map<string, string[]>();
  // The edges are sorted by `from`, so every list is too.
  for (const { from, to, rel, fromBrain, mounted } of graph.edges) {
    if (rel !== 'supersedes' || from === to || !mounted || !sources.has(fromBrain)) continue;
    const by = map.get(to);
    if (by === undefined) map.set(to, [from]);
    else by.push(from);
  }
  return map;
}
