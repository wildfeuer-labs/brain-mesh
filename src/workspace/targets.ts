import { classifyTarget, resolveLink } from '../brain/links.js';
import type { BrainModel, WorkspaceModel } from './load.js';

/** Where a link of a note leads; `path` is workspace-relative and `brain` the folder it names. */
export type ResolvedTarget =
  /** An external URL or a pure anchor. */
  | { kind: 'none' }
  /** `inWorkspace` is false for an absolute target or one that leaves the workspace, true for one not under `brains/`. */
  | { kind: 'outside'; inWorkspace: boolean }
  | { kind: 'to-personal'; path: string }
  | { kind: 'ok' | 'unmounted' | 'missing'; path: string; brain: string }
  /** The brain folder differs only in case; `actual` is its real name. */
  | { kind: 'case'; path: string; brain: string; actual: string };

const cache = new WeakMap<WorkspaceModel, Map<string, string>>();

/** Lowercase name to actual name of every entry directly under `brains/`. Memoized per model. */
export function brainFoldersOf(ws: WorkspaceModel): Map<string, string> {
  let folders = cache.get(ws);
  if (folders !== undefined) return folders;
  folders = new Map();
  for (const p of ws.paths) {
    const parts = p.split('/');
    if (parts.length === 2) folders.set(parts[1]!.toLowerCase(), parts[1]!);
  }
  cache.set(ws, folders);
  return folders;
}

/** Resolves the link `url` of brain `b`, written in the file at the workspace-relative path `from`. */
export function resolveTarget(ws: WorkspaceModel, b: BrainModel, from: string, url: string): ResolvedTarget {
  const target = classifyTarget(url);
  if (target.kind !== 'path') return { kind: 'none' };
  const path = resolveLink(from, target.path);
  if (path === null) return { kind: 'outside', inWorkspace: false };
  const parts = path.split('/');
  if (parts[0] !== 'brains' || parts.length < 2) return { kind: 'outside', inWorkspace: true };
  const brain = parts[1]!;
  if (b.type === 'shared' && brain === 'personal') return { kind: 'to-personal', path };
  if (ws.paths.has(path)) return { kind: 'ok', path, brain };
  if (ws.paths.has(`brains/${brain}`)) return { kind: 'missing', path, brain };
  const actual = brainFoldersOf(ws).get(brain.toLowerCase());
  return actual === undefined ? { kind: 'unmounted', path, brain } : { kind: 'case', path, brain, actual };
}
