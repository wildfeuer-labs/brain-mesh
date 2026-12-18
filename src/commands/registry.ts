import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { git, gitOk, pushFailure } from '../git.js';
import type { Host, SettingOutcome } from '../host/host.js';
import { packageVersion } from '../meta.js';
import { registryFiles } from '../registry/scaffold.js';
import { findWorkspaceRoot } from '../workspace/find.js';
import type { CommandDef } from '../main.js';
import { assertPinMatches, renderingWorkspaceRoot, record, workspaceRoot } from './mount.js';
import { CliError, ErrorCode, type Warning } from '../output.js';
import { loadRegistry } from '../registry/cache.js';
import { renderWorkspace } from '../render/workspace.js';
import { readMesh, readMounts, setRegistry } from '../workspace/mesh-edit.js';
import { assertConfigClean, assertEmptyRemote, assertGitIdentity, identityArgs } from '../workspace/repo.js';
import { absoluteUrl } from '../workspace/url.js';
import { classifyChange, validateRegistry, type ChangeKind, type RegistryProblem } from '../registry/validate.js';

export interface RegistryCheckData {
  valid: boolean;
  problems: RegistryProblem[];
  change: ChangeKind | null;
  auto_merge: boolean;
}

/** `registry check [--base <ref>]`: validates the registry in the current folder and says whether the change is a plain addition. */
export const registryCheckCommand: CommandDef = {
  name: 'registry check',
  description: 'validate a registry and say whether a pull request is a plain addition of one brain',
  configure: (cmd) => {
    cmd.option('--base <ref>', 'the ref the change is compared against (e.g. origin/main)');
  },
  run: async (ctx, _args, opts) => {
    const { problems } = await validateRegistry(ctx.cwd);
    const valid = problems.length === 0;
    const change = typeof opts.base === 'string' ? await classifyChange(ctx.cwd, opts.base) : null;
    const autoMerge = valid && change?.kind === 'addition';
    const output = process.env.GITHUB_OUTPUT;
    if (output !== undefined && output !== '') await appendFile(output, `auto_merge=${autoMerge}\n`, 'utf8');
    if (!valid) {
      throw new CliError(ErrorCode.RegistryInvalid, `the registry has ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `${p.path}: ${p.message}`).join('\n')}`);
    }
    const data: RegistryCheckData = { valid, problems, change, auto_merge: autoMerge };
    const text = autoMerge ? `registry is valid; ${(change as { id: string }).id} is a plain addition (auto-merge)` : 'registry is valid';
    return { data, text };
  },
};

/**
 * Points the workspace at the registry `url`: checks the pin, git identity, a clean `mesh.yaml` and the
 * registry itself before touching `mesh.yaml`, then sets it, renders, commits and pushes.
 * The same URL again changes nothing (`commit: null`).
 */
export async function useRegistry(root: string, url: string): Promise<{ commit: string | null; pushed: boolean; warnings: Warning[]; brains: number }> {
  await assertPinMatches(root);
  await assertGitIdentity(root);
  await assertConfigClean(root, 'registry use');
  const loaded = await loadRegistry(root, url);
  const warnings = [...loaded.warnings];
  if ((await readMesh(root)).registry === url) return { commit: null, pushed: false, warnings, brains: loaded.entries.length };
  await setRegistry(root, url);
  warnings.push(...(await renderWorkspace(root)).warnings);
  const r = await record(root, `Use registry ${url}`);
  warnings.push(...r.warnings);
  return { commit: r.commit, pushed: r.pushed, warnings, brains: loaded.entries.length };
}

/** `registry use <url>`: sets the registry of this workspace in mesh.yaml. */
export const registryUseCommand: CommandDef = {
  name: 'registry use',
  description: 'set the brain registry of this workspace: record it in mesh.yaml, commit and push',
  configure: (cmd) => {
    cmd.argument('<url>', 'clone URL of the registry');
  },
  run: async (ctx, args) => {
    const url = absoluteUrl(args[0]!, ctx.cwd);
    const root = await renderingWorkspaceRoot(ctx.cwd);
    const { brains, commit, pushed, warnings } = await useRegistry(root, url);
    const data = { registry: url, brains, commit, pushed };
    const text = commit === null ? `Registry is already ${url} (${brains} brains).` : `Using registry ${url} (${brains} brains)${pushed ? ', committed and pushed.' : '; committed locally, not pushed.'}`;
    return { data, text, warnings };
  },
};

/** `registry list [words...]`: the registered brains, those matching every word, with the mount mode of the mounted ones. */
export const registryListCommand: CommandDef = {
  name: 'registry list',
  description: 'list the brains of the registry, optionally only those matching every word',
  configure: (cmd) => {
    cmd.argument('[words...]', 'keep only brains whose text contains every word (case-insensitive)');
  },
  run: async (ctx, args) => {
    const root = await workspaceRoot(ctx.cwd);
    const words = args.map((w) => w.toLowerCase());
    const loaded = await loadRegistry(root);
    const modes = new Map((await readMounts(root)).map((m) => [m.id, m.mode]));
    const brains = loaded.entries
      .filter((e) => {
        const hay = [e.id, e.name, e.description, ...(e.topics ?? []), e.out_of_scope ?? ''].join('\n').toLowerCase();
        return words.every((w) => hay.includes(w));
      })
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((e) => ({ ...e, mounted: modes.get(e.id) ?? null }));
    const text =
      loaded.entries.length === 0
        ? 'The registry has no brains yet.'
        : brains.length === 0
          ? 'No registered brain matches.'
          : brains.map((b) => `${b.id}  ${b.name}: ${b.description}${b.mounted === null ? '' : `  (mounted: ${b.mounted})`}`).join('\n');
    return { data: { registry: loaded.url, stale: loaded.stale, brains }, text, warnings: loaded.warnings };
  },
};

/** The repo settings `registry new` applies, with the step an admin takes by hand when one is not applied. */
const SETTINGS = [
  { key: 'autoMerge', name: 'auto-merge', done: 'allowed auto-merge', step: 'allow auto-merge' },
  { key: 'deleteBranchOnMerge', name: 'delete branch on merge', done: 'turned on delete branch on merge', step: 'turn on delete branch on merge' },
  {
    key: 'ruleset',
    name: 'ruleset',
    done: 'added the ruleset',
    step: 'add a ruleset on the default branch to require a pull request (no approvals needed) and the `check` status check',
  },
] as const;
type SettingKey = (typeof SETTINGS)[number]['key'];

/** `W_REGISTRY_SETTINGS_SKIPPED`: what was changed, why each other setting was not, and the steps left for an admin. */
function settingsSkipped(outcomes: Record<SettingKey, SettingOutcome>): Warning {
  const done = SETTINGS.filter((s) => outcomes[s.key].applied);
  const left = SETTINGS.filter((s) => !outcomes[s.key].applied);
  const why = left.map((s) => `${s.name}: ${(outcomes[s.key] as { reason: string }).reason}`).join('; ');
  const head = done.length === 0 ? 'the repo settings were not changed' : `brain-mesh ${done.map((s) => s.done).join(' and ')}, but not the rest`;
  return {
    code: 'W_REGISTRY_SETTINGS_SKIPPED',
    message: `${head} (${why}); an admin of the repo should ${left.map((s) => s.step).join(', and ')}`,
  };
}

/** Error text of a failed host call, first line only. */
const reasonOf = (err: unknown) => (err instanceof Error ? err.message.trim().split('\n')[0]!.trim() : String(err));

/**
 * Applies the registry's repo settings, each on its own: the repo is pushed already, so a failing
 * call becomes that setting's reason, never an error, and does not stop the others.
 */
async function applySettings(host: Host, url: string): Promise<Record<SettingKey, SettingOutcome>> {
  const all = (reason: string): Record<SettingKey, SettingOutcome> => {
    const o: SettingOutcome = { applied: false, reason };
    return { autoMerge: o, deleteBranchOnMerge: o, ruleset: o };
  };
  const repo = host.repoOf(url);
  if (repo === null) return all('not a GitHub repo');
  let permission: Awaited<ReturnType<Host['permission']>>;
  try {
    permission = await host.permission(repo);
  } catch (err) {
    return all(reasonOf(err));
  }
  if (permission !== 'admin') return all(`you are not an admin of ${repo.owner}/${repo.name} (you have ${permission})`);
  const out = all('not tried');
  try {
    const r = await host.setRepoSettings(repo, { allowAutoMerge: true, deleteBranchOnMerge: true });
    out.autoMerge = r.autoMerge;
    out.deleteBranchOnMerge = r.deleteBranchOnMerge;
  } catch (err) {
    out.autoMerge = out.deleteBranchOnMerge = { applied: false, reason: reasonOf(err) };
  }
  try {
    out.ruleset = await host.protectDefaultBranch(repo, 'check');
  } catch (err) {
    out.ruleset = { applied: false, reason: reasonOf(err) };
  }
  return out;
}

/**
 * The registry repo's first commit, pushed to `url` from a temporary folder that is removed afterwards.
 * `identity` is `identityArgs` of the workspace, or empty outside one (git's own identity).
 */
async function pushNewRegistry(url: string, identity: string[]): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'brain-mesh-registry-'));
  try {
    const files = { ...(await registryFiles(packageVersion())), 'brains/.gitkeep': '' };
    for (const [rel, text] of Object.entries(files)) {
      const abs = join(dir, ...rel.split('/'));
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, text, 'utf8');
    }
    await gitOk(dir, ['init', '-q', '-b', 'main']);
    await gitOk(dir, ['add', '-A']);
    await gitOk(dir, [...identity, '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', 'Set up brain-mesh registry']);
    const commit = await gitOk(dir, ['rev-parse', 'HEAD']);
    const push = await git(dir, ['push', '-q', url, 'main'], { network: true });
    if (push.exitCode !== 0) throw new CliError(ErrorCode.Git, `the push to ${url} failed: ${pushFailure(push.stderr)}`);
    return commit;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** `registry new <git-url>`: fills an empty repo with a registry, sets up its auto-merge rules, and uses it when run in a workspace. */
export function registryNewCommand(deps: { host: Host }): CommandDef {
  return {
    name: 'registry new',
    description: 'set up an empty repo as a brain registry with an auto-merge workflow, and use it in this workspace if there is one',
    configure: (cmd) => {
      cmd.argument('<git-url>', 'clone URL of an empty repo');
    },
    run: async (ctx, args) => {
      const url = absoluteUrl(args[0]!, ctx.cwd);
      const root = await findWorkspaceRoot(ctx.cwd);
      if (root !== null) {
        // Workspace problems stop the command before anything is pushed.
        await assertPinMatches(root);
        await assertGitIdentity(root);
        await assertConfigClean(root, 'registry new');
      }
      await assertEmptyRemote(ctx.cwd, url, 'registry new');
      const commit = await pushNewRegistry(url, root === null ? [] : await identityArgs(root));

      const warnings: Warning[] = [];
      const outcomes = await applySettings(deps.host, url);
      const applied = SETTINGS.filter((s) => outcomes[s.key].applied).map((s) => s.name);
      const skipped = SETTINGS.filter((s) => !outcomes[s.key].applied).map((s) => s.name);
      const settings = skipped.length === 0 ? 'applied' : applied.length === 0 ? 'skipped' : 'partial';
      if (settings !== 'applied') warnings.push(settingsSkipped(outcomes));

      if (root !== null) {
        try {
          warnings.push(...(await useRegistry(root, url)).warnings);
        } catch (err) {
          const hint = `; ${url} is set up as a registry: run brain-mesh registry use ${url}`;
          throw err instanceof CliError ? new CliError(err.code, err.message + hint, err.exitCode) : err;
        }
      }
      const data = { url, settings, applied, skipped, used: root !== null, commit, pushed: true };
      const note = settings === 'applied' ? '' : settings === 'partial' ? ' (some repo settings not changed)' : ' (repo settings not changed)';
      const text = `Set up ${url} as a brain registry${note}${root !== null ? ' and use it in this workspace' : ''}.`;
      return { data, text, warnings };
    },
  };
}
