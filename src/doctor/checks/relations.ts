import { cycleGroups, shortestCycle } from '../../relations/cycles.js';
import { relationGraph, type RelationEdge } from '../../relations/graph.js';
import { hasRelations } from '../../types/builtin.js';
import type { WorkspaceModel } from '../../workspace/load.js';
import { finding, type Finding } from '../finding.js';
import { placeOf, wsPath } from '../layout.js';

/** The relations that may not form a cycle. */
const ACYCLIC = ['supersedes', 'part_of'] as const;

/** One finding for every brain in a cycle, on its first note there. `edges` are of one relation, without self edges. */
function cycles(rel: string, edges: readonly RelationEdge[]): Finding[] {
  const groups = cycleGroups(edges);
  const groupOf = new Map(groups.flatMap((group, i) => group.map((path) => [path, i] as const)));
  // Each group's own edges, so that no walk goes over the whole graph again.
  const inside = groups.map((): RelationEdge[] => []);
  for (const edge of edges) {
    const i = groupOf.get(edge.from);
    if (i !== undefined && groupOf.get(edge.to) === i) inside[i]!.push(edge);
  }
  return groups.flatMap((group, i) => {
    const brainOf = new Map(inside[i]!.map((edge) => [edge.from, edge.fromBrain]));
    const first = new Map<string, string>();
    for (const path of group) {
      const brain = brainOf.get(path)!;
      if (!first.has(brain)) first.set(brain, path);
    }
    return [...first].map(([brain, path]) =>
      finding('relation-cycle', { brain, path, message: `${rel} cycle: ${shortestCycle(inside[i]!, path).join(' → ')}` }),
    );
  });
}

/** Self relations, cycles and notes superseded twice, in brains that have the core relations. */
export function relationChecks(ws: WorkspaceModel): Finding[] {
  const checked = ws.brains.filter((b) => hasRelations(b.manifest?.schema));
  const sources = new Set(checked.map((b) => b.id));
  // A broken or unmounted target is another finding's business.
  const edges = relationGraph(ws).edges.filter((edge) => edge.mounted && sources.has(edge.fromBrain));

  const out = edges
    .filter((edge) => edge.from === edge.to)
    .map((edge) => finding('relation-self', { brain: edge.fromBrain, path: edge.from, message: `${edge.rel} points to the note itself` }));

  for (const rel of ACYCLIC) out.push(...cycles(rel, edges.filter((edge) => edge.rel === rel && edge.from !== edge.to)));

  // Only a note of a brain with relations can be reported as superseded: older brains get no new finding.
  const notes = new Map(checked.flatMap((b) => b.notes.filter((note) => placeOf(note.path).kind !== 'ignored').map((note) => [wsPath(b.dir, note.path), b.id] as const)));
  const supersededBy = new Map<string, string[]>();
  for (const { from, to, rel } of edges) {
    if (rel !== 'supersedes' || from === to) continue;
    const by = supersededBy.get(to);
    if (by === undefined) supersededBy.set(to, [from]);
    else by.push(from);
  }
  for (const [path, by] of supersededBy) {
    const brain = notes.get(path);
    if (brain === undefined || by.length < 2) continue;
    out.push(finding('superseded-twice', { brain, path, message: `superseded by ${by.length} notes: ${by.join(', ')}` }));
  }
  return out;
}
