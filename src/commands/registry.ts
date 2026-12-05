import { appendFile } from 'node:fs/promises';
import type { CommandDef } from '../main.js';
import { CliError, ErrorCode } from '../output.js';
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
