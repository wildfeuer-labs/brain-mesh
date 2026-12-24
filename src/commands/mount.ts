import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { git, gitOk } from '../git.js';
import type { Host } from '../host/host.js';
import type { CommandDef } from '../main.js';
import { assertFreeId, brainIdOf, cloneBrain, removeFolder, removeOrSay } from '../mount/clone.js';
import { packageVersion } from '../meta.js';
import { linkedBrains, offerIds, offerText, type LinkedBrain } from '../mount/offer.js';
import { checkPushRights } from '../mount/rights.js';
import { CliError, ErrorCode, ExitCode, type Warning } from '../output.js';
import { loadRegistry } from '../registry/cache.js';
import { RECORD_PATH, renderWorkspace } from '../render/workspace.js';
import { BrainId } from '../schemas/common.js';
import type { Mount } from '../schemas/mesh.js';
import { findWorkspaceRoot } from '../workspace/find.js';
import { editMesh, readMesh, readMounts } from '../workspace/mesh-edit.js';
import { WORKSPACE_CONFIG, assertConfigClean, assertGitIdentity, commitChanged, commitPaths, pullPush } from '../workspace/repo.js';
import { absoluteUrl } from '../workspace/url.js';

export interface MountInfo {
  id: string;
  type: 'personal' | 'shared';
  mode: 'personal' | 'read' | 'contribute';
  url: string | null;
  published: boolean;
  path: string;
  cloned: boolean;
  description: string | null;
}

const exists = (p: string) => stat(p).then(() => true, () => false);
const firstLine = (s: string) => s.trim().split('\n')[0]!.trim();

export async function workspaceRoot(cwd: string): Promise<string> {
  const root = await findWorkspaceRoot(cwd);
  if (root === null) throw new CliError(ErrorCode.NoWorkspace, `no mesh.yaml found in ${cwd} or any parent folder`, ExitCode.Failure);
  return root;
}

/**
 * The workspace root, for a command that renders and commits: refuses when mesh.yaml pins another
 * version, so an old CLI never pushes its old core under a newer pin (chunk 11 final review).
 */
export async function renderingWorkspaceRoot(cwd: string): Promise<string> {
  const root = await workspaceRoot(cwd);
  await assertPinMatches(root);
  return root;
}

/** Throws `E_PIN_MISMATCH` when mesh.yaml pins another version than this CLI. */
export async function assertPinMatches(root: string): Promise<void> {
  const pin = (await readMesh(root)).brain_mesh;
  if (pin !== packageVersion()) {
    throw new CliError(
      ErrorCode.PinMismatch,
      `this workspace is pinned to brain-mesh ${pin}, but this is ${packageVersion()}; run npx -y brain-mesh-ai-workspace@${pin} init, then use that version`,
    );
  }
}

/** The `description` of `brains/<id>/brain.yaml`; null when missing or unreadable. */
async function descriptionOf(root: string, id: string): Promise<string | null> {
  try {
    const m = parse(await readFile(join(root, 'brains', id, 'brain.yaml'), 'utf8')) as { description?: unknown } | null;
    return typeof m?.description === 'string' ? m.description : null;
  } catch {
    return null;
  }
}

/** Commits the workspace config and pulls/pushes; a commit of nothing (already recorded) is fine. */
export async function record(root: string, message: string): Promise<{ commit: string | null; pushed: boolean; warnings: Warning[] }> {
  const made = await commitPaths(root, WORKSPACE_CONFIG, message);
  const { pushed, warnings } = await pullPush(root);
  // The pull rebases our commit onto newer ones, so report the commit as it is now.
  const commit = made === null ? null : await gitOk(root, ['rev-parse', 'HEAD']);
  return { commit, pushed, warnings };
}

export interface MountData {
  id: string;
  url: string;
  mode: 'read' | 'contribute';
  path: string;
  commit: string | null;
  pushed: boolean;
  registered: boolean;
  /** The brains in its `links_to` that are not mounted, to offer as read mounts (spec 6.3). */
  linked: LinkedBrain[];
}

/** `mount <id-or-url>`: clones a shared brain into `brains/<id>`, records it in mesh.yaml, renders, commits and pushes. */
export function mountCommand(deps: { host: Host }): CommandDef {
  return {
    name: 'mount',
    description: 'mount a shared brain: clone it, record it in mesh.yaml, commit and push',
    configure: (cmd) => {
      cmd.argument('<id-or-url>', 'registered brain id, or clone URL of the shared brain');
      cmd.option('--mode <mode>', 'read or contribute', 'read');
    },
    run: async (ctx, args, opts) => {
      const mode = String(opts.mode);
      if (mode !== 'read' && mode !== 'contribute') throw new CliError(ErrorCode.Usage, `--mode must be read or contribute, not ${mode}`, ExitCode.Usage);
      const root = await renderingWorkspaceRoot(ctx.cwd);
      const warnings: Warning[] = [];

      const arg = args[0]!;
      const registered = BrainId.safeParse(arg).success;
      let url: string;
      let loaded: Awaited<ReturnType<typeof loadRegistry>> | undefined; // reused by the offer, so the registry is fetched once
      if (registered) {
        loaded = await loadRegistry(root).catch((err: unknown) => {
          if (err instanceof CliError && err.code === ErrorCode.NoRegistry) {
            throw new CliError(err.code, `${err.message}, or write ./${arg} to mount the local folder ${arg}`, err.exitCode);
          }
          throw err;
        });
        warnings.push(...loaded.warnings);
        const entry = loaded.entries.find((e) => e.id === arg);
        if (entry === undefined) throw new CliError(ErrorCode.NotRegistered, `${arg} is not in the registry; run brain-mesh registry list to see what is, or pass a git URL or ./path`, ExitCode.Usage);
        url = entry.url;
      } else url = absoluteUrl(arg, ctx.cwd);
      const id = brainIdOf(url);
      await assertGitIdentity(root);
      await assertConfigClean(root, 'mount');
      const mounts = await readMounts(root);
      if (mounts.some((m) => m.id === id)) throw new CliError(ErrorCode.MountExists, `${id} is already mounted`);
      await assertFreeId(root, id);
      if (mode === 'contribute') await checkPushRights(deps.host, url, warnings, 'use --mode read to mount it without them, or ask its owner for write access');

      const { manifest } = await cloneBrain(root, url, { id });
      const dir = join(root, 'brains', id);
      // The render record too: it is gitignored, but a stale one makes a later `upgrade` call AGENTS.md hand-edited.
      const before = await Promise.all([...WORKSPACE_CONFIG, RECORD_PATH].map(async (f) => [f, await readFile(join(root, f)).catch(() => null)] as const));
      // Only the commit itself is in the try: nothing that runs after it succeeded can roll it back.
      let made: boolean;
      try {
        await editMesh(root, (ms) => [...ms, { id, url, mode }]);
        const rendered = await renderWorkspace(root);
        warnings.push(...rendered.warnings);
        made = await commitChanged(root, WORKSPACE_CONFIG, `Mount ${id} (${mode})`);
      } catch (err) {
        await git(root, ['reset', '-q', '--', ...WORKSPACE_CONFIG]).catch(() => undefined); // unstage only the config files; the user's other staged files stay staged
        // the original bytes, so a hand-formatted file stays as it was
        for (const [f, bytes] of before) {
          if (bytes !== null) await writeFile(join(root, f), bytes).catch(() => undefined);
          else await rm(join(root, f), { force: true }).catch(() => undefined); // the render wrote one where there was none
        }
        const failure = err instanceof CliError && err.code === ErrorCode.Git ? new CliError(err.code, `${err.message}; nothing was mounted`, err.exitCode) : err;
        throw await removeOrSay(dir, `brains/${id}/`, failure);
      }
      const { pushed, warnings: pushWarnings } = await pullPush(root);
      warnings.push(...pushWarnings);
      // The pull rebases our commit onto newer ones, so report the commit as it is now.
      const commit = made ? await gitOk(root, ['rev-parse', 'HEAD']) : null;
      // The offer runs after the push and never throws, so it cannot fail the mount.
      const offer = await linkedBrains(root, offerIds(manifest.links_to, id, mounts.map((m) => m.id)), loaded);
      warnings.push(...offer.warnings);
      const data: MountData = { id, url, mode, path: `brains/${id}`, commit, pushed, registered, linked: offer.linked };
      const text = [`Mounted ${id} (${mode}) at brains/${id}/${pushed ? ', committed and pushed.' : '; committed locally, not pushed.'}`, ...offerText(id, offer.linked)].join('\n');
      return { data, text, warnings };
    },
  };
}

/** `mounts`: the personal brain and every mount in mesh.yaml order. */
export const mountsCommand: CommandDef = {
  name: 'mounts',
  description: 'list the personal brain and the mounted shared brains',
  run: async (ctx) => {
    const root = await workspaceRoot(ctx.cwd);
    const mounts = await readMounts(root);
    const brains: MountInfo[] = [];
    const personalCloned = await exists(join(root, 'brains', 'personal'));
    brains.push({ id: 'personal', type: 'personal', mode: 'personal', url: null, published: false, path: 'brains/personal', cloned: personalCloned, description: await descriptionOf(root, 'personal') });
    for (const m of mounts) {
      const cloned = await exists(join(root, 'brains', m.id));
      brains.push({ id: m.id, type: 'shared', mode: m.mode, url: m.url ?? null, published: m.url !== undefined, path: `brains/${m.id}`, cloned, description: cloned ? await descriptionOf(root, m.id) : null });
    }
    const text = brains.map((b) => `${b.id}  ${b.mode}${b.cloned ? '' : '  (not cloned)'}${b.published || b.type === 'personal' ? '' : '  (unpublished)'}`).join('\n');
    return { data: { brains }, text };
  },
};

/** Why `brains/<id>` holds work that unmounting would lose; null when it holds none. */
async function unsavedWork(dir: string, mount: Mount): Promise<string | null> {
  if (mount.url === undefined) return `${mount.id} is not published, so brains/${mount.id}/ is its only copy`;
  if (!(await exists(dir))) return null;
  if (!(await exists(join(dir, '.git')))) return `brains/${mount.id}/ is not a git clone, so its files may be the only copy`;
  const status = await git(dir, ['status', '--porcelain', '--untracked-files=all']);
  if (status.exitCode !== 0) return `git status failed in brains/${mount.id}/: ${firstLine(status.stderr)}`;
  if (status.stdout.trim() !== '') return `brains/${mount.id}/ has uncommitted changes`;
  // Resolve HEAD first: on an unborn HEAD (empty clone, no commits) `git log HEAD` fails with
  // "ambiguous argument". Only include HEAD in the refs when it exists.
  const head = await git(dir, ['rev-parse', '--verify', '-q', 'HEAD']);
  const refs = head.exitCode === 0 ? ['--branches', 'HEAD'] : ['--branches'];
  const ahead = await git(dir, ['log', ...refs, '--not', '--remotes', '--oneline']);
  if (ahead.exitCode !== 0) return `git log failed in brains/${mount.id}/: ${firstLine(ahead.stderr)}`;
  if (ahead.stdout.trim() !== '') return `brains/${mount.id}/ has commits that are on no remote branch`;
  const stash = await git(dir, ['stash', 'list']);
  if (stash.exitCode !== 0) return `git stash list failed in brains/${mount.id}/: ${firstLine(stash.stderr)}`;
  if (stash.stdout.trim() !== '') return `brains/${mount.id}/ has stashed changes`;
  return null;
}

/**
 * `unmount <id>`: drops the mesh.yaml entry, renders, commits and pushes, then removes `brains/<id>`
 * with `remove`. A folder that cannot be removed (e.g. held open on Windows) is kept with `W_FOLDER_KEPT`.
 */
export const unmountCommandFor = (remove: (dir: string) => Promise<void>): CommandDef => ({
  name: 'unmount',
  description: 'unmount a shared brain: remove it from mesh.yaml, commit and push, delete its folder',
  configure: (cmd) => {
    cmd.argument('<id>', 'id of the mounted brain');
    cmd.option('--force', 'unmount even when the folder holds uncommitted or unpushed work');
  },
  run: async (ctx, args, opts) => {
    const id = args[0]!;
    const root = await renderingWorkspaceRoot(ctx.cwd);
    const mount = (await readMounts(root)).find((m) => m.id === id);
    if (mount === undefined) throw new CliError(ErrorCode.UnknownBrain, `unknown brain: ${id} is not a mount in mesh.yaml`, ExitCode.Usage);
    if (id === 'personal') throw new CliError(ErrorCode.Usage, 'personal is the workspace brain, not a mount; it cannot be unmounted', ExitCode.Usage);
    const dir = join(root, 'brains', id);
    await assertGitIdentity(root);
    await assertConfigClean(root, 'unmount');
    if (opts.force !== true) {
      const why = await unsavedWork(dir, mount);
      if (why !== null) throw new CliError(ErrorCode.MountDirty, `${why}; push or copy that work first, or pass --force to delete it`);
    }
    const warnings: Warning[] = [];
    await editMesh(root, (ms) => ms.filter((m) => m.id !== id));
    warnings.push(...(await renderWorkspace(root)).warnings);
    const r = await record(root, `Unmount ${id}`);
    warnings.push(...r.warnings);
    let removed = true;
    try {
      await remove(dir);
    } catch (err) {
      removed = false;
      const why = err instanceof Error ? firstLine(err.message) : String(err);
      warnings.push({ code: 'W_FOLDER_KEPT', message: `${id} is unmounted, but brains/${id}/ could not be deleted (${why}); delete it by hand once nothing holds it open` });
    }
    const data = { id, removed, commit: r.commit, pushed: r.pushed };
    return { data, text: `Unmounted ${id}${r.pushed ? '; committed and pushed.' : '; committed locally, not pushed.'}${removed ? '' : ` Delete brains/${id}/ by hand.`}`, warnings };
  },
});

export const unmountCommand: CommandDef = unmountCommandFor(removeFolder);
