import { statSync } from 'node:fs';
import { join } from 'node:path';
import { splitFrontmatter } from '../brain/frontmatter.js';
import { withoutGenerated } from '../brain/generated.js';
import { noteHead, type NoteHead } from '../brain/head.js';
import { wsPath } from '../doctor/layout.js';
import type { Warning } from '../output.js';
import { RELATION_FIELDS } from '../types/builtin.js';
import { typesOf } from '../types/brain-types.js';
import type { BrainModel, NoteModel, WorkspaceModel } from '../workspace/load.js';
import { notCloned, selectBrains } from '../workspace/select.js';
import { BODY_LINK, compare, relationGraph, type RelationEdge } from './graph.js';
import { unreadRelations } from './unread.js';

export interface RelatedEntry {
  /** 1 for an edge of the start note. */
  hop: number;
  /** The relation, or `link` for a link in the text. */
  rel: string;
  /** `out`: stored on `via`. `in`: a backlink, stored on `path`. */
  direction: 'out' | 'in';
  /** The note the walk came from; workspace-relative, like `path`. */
  via: string;
  path: string;
  brain: string;
  /** Null, like `type` and `summary`, when the note isn't loaded. */
  title: string | null;
  type: string | null;
  summary: string | null;
  /** True when the brain of `path` isn't mounted. */
  unmounted: boolean;
}

export interface RelatedData {
  path: string;
  brain: string;
  title: string;
  type: string | null;
  summary: string | null;
  rel: string | null;
  depth: number;
  /** Ids of the brains walked, in the order `search` uses. */
  brains: string[];
  related: RelatedEntry[];
  /** Notes of the last hop with entries further on, sorted; empty when the walk is complete. */
  more: string[];
}

interface LoadedNote {
  brain: string;
  note: NoteModel;
}

const headOf = (note: NoteModel): NoteHead => noteHead(note.path, withoutGenerated(splitFrontmatter(note.text).body), note.frontmatter);

/** Whether the mounted target `path` is a file; a folder can be named like a note. */
function isFile(ws: WorkspaceModel, notes: ReadonlyMap<string, LoadedNote>, path: string): boolean {
  // A file that couldn't be read, or of a brain that isn't loaded, is no note of the model.
  return notes.has(path) || statSync(join(ws.root, ...path.split('/')), { throwIfNoEntry: false })?.isFile() === true;
}

/** What the answer may lack: brains that weren't loaded and relations that weren't read. */
function gaps(ws: WorkspaceModel, start: string, brains: readonly BrainModel[], o: { rel?: string; brains?: readonly string[] }): Warning[] {
  const out = o.brains === undefined ? ws.missing.map(notCloned) : [];
  if (ws.meshError !== null) {
    out.push({ code: 'W_MESH_INVALID', message: `mesh.yaml is invalid (${ws.meshError}), so only the personal brain was read; the answer may be incomplete` });
  }
  if (o.rel === BODY_LINK) return out;
  const own = ws.brains.filter((b) => start.startsWith(`${b.dir}/`) && !brains.includes(b));
  return [...out, ...unreadRelations(ws, [...brains, ...own], o.rel)];
}

/** `start` is the workspace-relative path of a loaded note. */
export function relatedNotes(
  ws: WorkspaceModel,
  start: string,
  o: { rel?: string; depth?: number; brains?: readonly string[] } = {},
): { data: RelatedData; warnings: Warning[] } {
  const depth = o.depth ?? 1;
  const { brains, warnings } = selectBrains(ws, o.brains);
  const notes = new Map<string, LoadedNote>(ws.brains.flatMap((b) => b.notes.map((note) => [wsPath(b.dir, note.path), { brain: b.id, note }])));
  const graph = relationGraph(ws, { bodyLinks: o.rel === undefined || o.rel === BODY_LINK });

  const seen = new Set<RelationEdge>();
  /** The edges of `via` that are entries and not listed yet, with their other end. */
  function* open(via: string): Generator<{ edge: RelationEdge; direction: 'out' | 'in'; path: string; brain: string; unmounted: boolean }> {
    for (const direction of ['out', 'in'] as const) {
      for (const edge of direction === 'out' ? graph.outgoing(via) : graph.incoming(via)) {
        const [path, brain] = direction === 'out' ? [edge.to, edge.toBrain] : [edge.from, edge.fromBrain];
        const unmounted = direction === 'out' && !edge.mounted;
        if (seen.has(edge) || edge.from === edge.to) continue;
        if (o.rel !== undefined && edge.rel !== o.rel) continue;
        // The ids as asked for, so the entries of a mount that isn't cloned stay.
        if (o.brains !== undefined && !o.brains.includes(brain)) continue;
        if (!path.endsWith('.md') || (!unmounted && !isFile(ws, notes, path))) continue;
        yield { edge, direction, path, brain, unmounted };
      }
    }
  }

  const related: RelatedEntry[] = [];
  const visited = new Set([start]);
  let frontier = [start];
  for (let hop = 1; hop <= depth; hop++) {
    const next: string[] = [];
    // In path order, so an edge between two notes of the same hop always gets the same `via`.
    for (const via of frontier.sort(compare)) {
      for (const { edge, direction, path, brain, unmounted } of open(via)) {
        seen.add(edge);
        const loaded = notes.get(path);
        const head = loaded === undefined ? { title: null, type: null, summary: null } : headOf(loaded.note);
        related.push({ hop, rel: edge.rel, direction, via, path, brain, ...head, unmounted });
        if (!unmounted && !visited.has(path)) {
          visited.add(path);
          next.push(path);
        }
      }
    }
    frontier = next;
  }
  const more = frontier.filter((path) => !open(path).next().done).sort(compare);
  // `out` sorts before `in`.
  related.sort(
    (a, b) => a.hop - b.hop || compare(a.via, b.via) || compare(b.direction, a.direction) || compare(a.rel, b.rel) || compare(a.path, b.path),
  );

  const { brain, note } = notes.get(start)!;
  return {
    data: { path: start, brain, ...headOf(note), rel: o.rel ?? null, depth, brains: brains.map((b) => b.id), related, more },
    warnings: [...warnings, ...gaps(ws, start, brains, o)],
  };
}

/** Every name `--rel` accepts, sorted. */
export function knownRelations(ws: WorkspaceModel): string[] {
  const names = new Set([BODY_LINK, ...RELATION_FIELDS]);
  for (const b of ws.brains) {
    for (const type of typesOf(b).types.values()) {
      for (const [field, spec] of type.fields) if (spec.kind === 'link' || spec.kind === 'links') names.add(field);
    }
  }
  return [...names].sort(compare);
}
