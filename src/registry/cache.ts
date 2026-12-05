import { access, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { CliError, ErrorCode, type Warning } from '../output.js';
import { git, gitOk } from '../git.js';
import type { RegistryEntry } from '../schemas/registry.js';
import { readMesh } from '../workspace/mesh-edit.js';
import { validateRegistry } from './validate.js';

/** brain-mesh's own clone of the registry, relative to the workspace root. */
export const REGISTRY_CACHE = '.mesh/registry';

/** The registry set in `mesh.yaml`; throws `E_NO_REGISTRY` when there is none. */
export async function registryUrl(root: string): Promise<string> {
  const url = (await readMesh(root)).registry;
  if (url === undefined) throw new CliError(ErrorCode.NoRegistry, 'no registry is set in mesh.yaml; run brain-mesh registry use <url>');
  return url;
}

/** The cache's origin URL, or null when there is no usable cache. */
async function cachedOrigin(dir: string): Promise<string | null> {
  // Without its own .git, git would find the workspace's repo above the folder.
  if (!(await access(join(dir, '.git')).then(() => true, () => false))) return null;
  const r = await git(dir, ['remote', 'get-url', 'origin']);
  return r.exitCode === 0 ? r.stdout.trim() : null;
}

/** Brings the cache up to date: clones it, or fetches; `stale` when the fetch failed and the cache is as last fetched. Throws `E_GIT` when a clone fails. */
async function refresh(root: string, dir: string, url: string): Promise<{ stale: boolean }> {
  if ((await cachedOrigin(dir)) !== url) {
    await rm(dir, { recursive: true, force: true });
    await gitOk(root, ['clone', '--depth', '1', '-q', url, REGISTRY_CACHE], { network: true });
    return { stale: false };
  }
  const fetched = await git(dir, ['fetch', '--depth', '1', '-q', 'origin'], { network: true });
  if (fetched.exitCode !== 0) return { stale: true };
  // The cache is brain-mesh's own: a hard reset is safe here and nowhere else.
  const toOrigin = await git(dir, ['reset', '--hard', '-q', 'origin/HEAD'], { network: true });
  if (toOrigin.exitCode !== 0) await gitOk(dir, ['reset', '--hard', '-q', 'FETCH_HEAD'], { network: true });
  return { stale: false };
}

/**
 * The registry's entries, read from the cached clone in `.mesh/registry/`. The cache is cloned on
 * first use, replaced when the registry URL changes and fetched otherwise; when the fetch fails
 * the cached entries are returned as `stale`. An invalid entry is left out with a warning.
 */
export async function loadRegistry(
  root: string,
  url?: string,
): Promise<{ url: string; entries: RegistryEntry[]; warnings: Warning[]; stale: boolean }> {
  const target = url ?? (await registryUrl(root));
  const dir = join(root, REGISTRY_CACHE);
  const { stale } = await refresh(root, dir, target);
  const { entries, problems } = await validateRegistry(dir);
  const rootProblem = problems.find((p) => p.path === 'registry.yaml');
  if (rootProblem !== undefined) throw new CliError(ErrorCode.NotARegistry, `${target} is not a registry: ${rootProblem.message}`);
  const warnings: Warning[] = [];
  if (stale) warnings.push({ code: 'W_REGISTRY_STALE', message: `could not reach ${target}; showing the registry as last fetched` });
  for (const p of problems) {
    warnings.push({ code: 'W_REGISTRY_ENTRY_INVALID', message: `${p.path} is left out: ${p.message}` });
  }
  return { url: target, entries, warnings, stale };
}
