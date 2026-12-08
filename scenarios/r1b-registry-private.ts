import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { CheckResult } from './lib/checks.js';
import { scenario } from './lib/scenario.js';
import { SetupError } from './lib/workspace.js';

const WARNING = 'W_REGISTRY_SETTINGS_SKIPPED';
/** Reasons brain-mesh writes itself (registry.ts `applySettings`), which are not GitHub's. */
export const OWN_REASONS = /^(not tried$|not a GitHub repo$|you are not an admin of )/;

const result = (name: string, ok: boolean, detail: string): CheckResult => ({ name, ok, detail: ok ? '' : detail });
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The reason the warning gives for `setting` (`<setting>: <reason>` up to the next `;` or `)`), or null. */
export function reasonFor(text: string, setting: string): string | null {
  const m = new RegExp(`(?:^|[(;]\\s*)${setting}: ([^;)]+)`).exec(text);
  return m ? m[1]!.trim() : null;
}

export default scenario({
  id: 'R1b',
  title: 'Set up a private registry on GitHub Free',
  group: 'registry',
  agent: false,
  setup: async (ctx) => {
    try {
      await ctx.scratch.create(ctx.names.registryPrivate, 'private');
    } catch (e) {
      throw new SetupError(`private registry repo: ${message(e)}`);
    }
  },
  steps: async (ctx) => {
    const out: CheckResult[] = [];
    const repo = ctx.names.registryPrivate;
    const url = `https://github.com/${repo}.git`;
    // outside any workspace, so the registry chain's mesh.yaml keeps R1a's registry
    const cwd = join(ctx.attemptDir, 'no workspace');
    await mkdir(cwd, { recursive: true });

    const made = await ctx.bm(['registry', 'new', url, '--json'], cwd);
    out.push(result('registry new ok', made.env.ok, `registry new: ${JSON.stringify(made.env.error ?? made.stdout.slice(0, 300))}`));
    out.push(result('settings partial', made.env.data?.settings === 'partial', `settings was ${made.env.data?.settings} (applied: ${JSON.stringify(made.env.data?.applied)}, skipped: ${JSON.stringify(made.env.data?.skipped)})`));

    const r = await ctx.exec('gh', ['api', `repos/${repo}`]);
    const settings = r.code === 0 ? (JSON.parse(r.stdout) as { delete_branch_on_merge?: boolean }) : null;
    out.push(
      result(
        'delete branch on merge on',
        settings?.delete_branch_on_merge === true,
        settings ? `delete_branch_on_merge is ${settings.delete_branch_on_merge}` : `gh api repos/${repo} failed: ${r.stderr.trim()}`,
      ),
    );

    const warning = (made.env.warnings ?? []).find((w) => w.code === WARNING);
    out.push(result(`${WARNING} given`, warning !== undefined, `warnings: ${JSON.stringify(made.env.warnings ?? [])}`));
    if (warning) {
      for (const setting of ['ruleset', 'auto-merge']) {
        const reason = reasonFor(warning.message, setting);
        out.push(
          result(
            `GitHub's reason for the ${setting}`,
            reason !== null && reason !== '' && !OWN_REASONS.test(reason),
            reason === null ? `the warning gives no reason for the ${setting}: ${JSON.stringify(warning.message)}` : `the ${setting} reason is ${JSON.stringify(reason)}`,
          ),
        );
      }
    }
    return out;
  },
});
