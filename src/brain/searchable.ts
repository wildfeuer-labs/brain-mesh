/**
 * Notes `search` reads and body links count from: not the brain's AGENTS.md/CLAUDE.md, not `types/` (definitions and
 * templates), nothing under a dot folder. `path` is brain-relative.
 */
export function searchable(path: string): boolean {
  if (path === 'AGENTS.md' || path === 'CLAUDE.md' || path.startsWith('types/')) return false;
  return !path.split('/').some((seg) => seg.startsWith('.'));
}
