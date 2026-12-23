import { CliError, ErrorCode, ExitCode, type Warning } from '../output.js';
import type { BrainModel, WorkspaceModel } from './load.js';

const byString = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The ids of a `--brain <ids>` option; undefined when it isn't given. */
export function parseBrainIds(value: unknown): string[] | undefined {
  if (typeof value !== 'string') return undefined;
  const ids = value
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '');
  if (ids.length === 0) throw new CliError(ErrorCode.Usage, '--brain needs at least one brain id', ExitCode.Usage);
  return ids;
}

/** For a mount whose brain isn't in the workspace. */
export const notCloned = (id: string): Warning => ({ code: 'W_BRAIN_MISSING', message: `brain ${id} is not cloned in this workspace; skipped` });

/** The loaded brains, all or those in `ids`: personal first, then in mount order, then by id. */
export function selectBrains(ws: WorkspaceModel, ids?: readonly string[]): { brains: BrainModel[]; warnings: Warning[] } {
  const warnings: Warning[] = [];
  const mountOrder = (ws.mesh?.mounts ?? []).map((m) => m.id);
  const rank = (id: string) => (id === 'personal' ? -1 : mountOrder.includes(id) ? mountOrder.indexOf(id) : mountOrder.length);
  let brains = [...ws.brains].sort((a, b) => rank(a.id) - rank(b.id) || byString(a.id, b.id));
  if (ids !== undefined) {
    const known = new Set([...ws.brains.map((b) => b.id), ...ws.missing, ...mountOrder]);
    for (const id of ids) {
      if (!known.has(id)) throw new CliError(ErrorCode.UnknownBrain, `unknown brain: ${id}`, ExitCode.Usage);
      if (!ws.brains.some((b) => b.id === id)) warnings.push(notCloned(id));
    }
    brains = brains.filter((b) => ids.includes(b.id));
  }
  return { brains, warnings };
}
