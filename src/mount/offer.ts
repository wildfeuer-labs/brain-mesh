import { CliError, ErrorCode, type Warning } from '../output.js';
import type { RegistryEntry } from '../schemas/registry.js';
import { loadRegistry } from '../registry/cache.js';

/** A brain the mounted brain's `links_to` names and the workspace has not mounted (spec 6.3). */
export interface LinkedBrain {
  id: string;
  url: string | null;
  description: string | null;
  registered: boolean;
}

/** Ids from `linksTo` worth offering: not `personal`, not `self`, not in `mounted`; first occurrence, in order. */
export function offerIds(linksTo: readonly string[] | undefined, self: string, mounted: readonly string[]): string[] {
  const skip = new Set(['personal', self, ...mounted]);
  return [...new Set((linksTo ?? []).filter((id) => !skip.has(id)))];
}

const unregistered = (id: string): LinkedBrain => ({ id, url: null, description: null, registered: false });

/**
 * Resolves `ids` through the workspace's registry; never throws. Does not touch the registry when `ids` is empty.
 * Pass `loaded`, the entries an earlier `loadRegistry` returned, to use them instead of fetching again;
 * that call's warnings are its caller's, so none are returned.
 */
export async function linkedBrains(
  root: string,
  ids: readonly string[],
  loaded?: { entries: readonly RegistryEntry[] },
): Promise<{ linked: LinkedBrain[]; warnings: Warning[] }> {
  if (ids.length === 0) return { linked: [], warnings: [] };
  try {
    const { entries, warnings } = loaded === undefined ? await loadRegistry(root) : { entries: loaded.entries, warnings: [] };
    const linked = ids.map((id) => {
      const e = entries.find((x) => x.id === id);
      return e === undefined ? unregistered(id) : { id, url: e.url, description: e.description, registered: true };
    });
    return { linked, warnings };
  } catch (err) {
    const linked = ids.map(unregistered);
    if (err instanceof CliError && err.code === ErrorCode.NoRegistry) return { linked, warnings: [] };
    const reason = err instanceof Error ? err.message : String(err);
    return { linked, warnings: [{ code: 'W_LINKED_UNRESOLVED', message: `could not look up the linked brains in the registry (${reason}); mount them by git URL` }] };
  }
}

/** The text lines after the mount line; [] when nothing is linked. */
export function offerText(brain: string, linked: readonly LinkedBrain[]): string[] {
  const lines: string[] = [];
  const registered = linked.filter((b) => b.registered);
  if (registered.length > 0) {
    const list = registered.map((b) => (b.description === null ? b.id : `${b.id} (${b.description})`)).join(', ');
    const ids = registered.map((b) => b.id);
    lines.push(`${brain} links to brains you haven't mounted: ${list}. Mount with: brain-mesh mount ${ids.join(' / brain-mesh mount ')}`);
  }
  const rest = linked.filter((b) => !b.registered).map((b) => b.id);
  // also when no registry is set or the lookup failed, so not "the registry"
  const it = rest.length === 1 ? 'it' : 'them';
  if (rest.length > 0) lines.push(`Not found in a registry: ${rest.join(', ')}; mount ${it} by git URL if you know ${it}.`);
  return lines;
}
