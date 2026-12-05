import { appendFile } from 'node:fs/promises';
import type { CommandDef } from '../main.js';
import { assertPinMatches, renderingWorkspaceRoot, record, workspaceRoot } from './mount.js';
import { CliError, ErrorCode, type Warning } from '../output.js';
import { loadRegistry } from '../registry/cache.js';
import { renderWorkspace } from '../render/workspace.js';
import { readMesh, readMounts, setRegistry } from '../workspace/mesh-edit.js';
import { assertConfigClean, assertGitIdentity } from '../workspace/repo.js';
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
    const text = brains.map((b) => `${b.id}  ${b.name}: ${b.description}${b.mounted === null ? '' : `  (mounted: ${b.mounted})`}`).join('\n');
    return { data: { registry: loaded.url, stale: loaded.stale, brains }, text, warnings: loaded.warnings };
  },
};
