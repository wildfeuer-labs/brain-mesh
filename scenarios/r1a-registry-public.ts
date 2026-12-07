import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { CheckResult } from './lib/checks.js';
import type { Ctx } from './lib/scenario.js';
import { scenario } from './lib/scenario.js';
import { git, headOf, SetupError, statusOf } from './lib/workspace.js';

const SUBJECT = 'Set up brain-mesh registry';
const FILES = ['registry.yaml', 'README.md', '.github/workflows/registry.yml'];

const result = (name: string, ok: boolean, detail: string): CheckResult => ({ name, ok, detail: ok ? '' : detail });
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** `gh api <path>` as JSON. */
async function ghJson(ctx: Ctx, path: string): Promise<any> {
  const r = await ctx.exec('gh', ['api', path]);
  if (r.code !== 0) throw new Error(`gh api ${path} failed: ${r.stderr.trim()}`);
  return JSON.parse(r.stdout);
}

interface Rule { type: string; parameters?: { required_status_checks?: { context: string }[] } }
interface Ruleset { id: number; name: string; target: string; enforcement: string; conditions?: { ref_name?: { include?: string[] } }; rules?: Rule[] }

/** The ruleset checks: one active ruleset on the default branch with a `pull_request` rule and the `check` status. */
async function rulesetCheck(ctx: Ctx, repo: string): Promise<CheckResult> {
  const name = 'ruleset requires a PR and the check status';
  const list = (await ghJson(ctx, `repos/${repo}/rulesets`)) as { id: number }[];
  const seen: string[] = [];
  for (const { id } of list) {
    const rs = (await ghJson(ctx, `repos/${repo}/rulesets/${id}`)) as Ruleset;
    const include = rs.conditions?.ref_name?.include ?? [];
    const rules = rs.rules ?? [];
    const onDefault = rs.target === 'branch' && (include.includes('~DEFAULT_BRANCH') || include.includes('refs/heads/main'));
    const pr = rules.some((r) => r.type === 'pull_request');
    const check = rules.some((r) => r.type === 'required_status_checks' && (r.parameters?.required_status_checks ?? []).some((c) => c.context === 'check'));
    if (onDefault && rs.enforcement === 'active' && pr && check) return result(name, true, '');
    seen.push(`"${rs.name}" (${rs.enforcement}, ${rs.target} ${include.join(',') || '-'}, rules ${rules.map((r) => r.type).join(',') || '-'})`);
  }
  return result(name, false, list.length === 0 ? `${repo} has no ruleset` : `no ruleset matches; found ${seen.join('; ')}`);
}

export default scenario({
  id: 'R1a',
  title: 'Set up a public registry',
  group: 'registry',
  agent: false,
  steps: async (ctx) => {
    const out: CheckResult[] = [];
    const root = ctx.ws.root;
    const repo = ctx.names.registry;
    const url = ctx.registryUrl;

    // `registry new` in the chain's workspace (brain-sandbox mounted)
    const made = await ctx.bm(['registry', 'new', url, '--json'], root);
    out.push(result('registry new ok', made.env.ok, `registry new: ${JSON.stringify(made.env.error ?? made.stdout.slice(0, 300))}`));
    out.push(result('settings applied', made.env.data?.settings === 'applied', `settings was ${made.env.data?.settings}; warnings: ${JSON.stringify(made.env.warnings ?? [])}`));

    // the repo on GitHub: one commit with the registry files, the workflow pinned to the version under test
    const clone = join(ctx.attemptDir, 'registry clone');
    try {
      await git(ctx.attemptDir, 'clone', '-q', url, clone);
    } catch (e) {
      throw new SetupError(`git clone ${url} failed: ${message(e)}`);
    }
    const subjects = (await git(clone, 'log', '--format=%s')).split('\n').filter((l) => l !== '');
    out.push(result('one setup commit', subjects.length === 1 && subjects[0] === SUBJECT, `${repo} has ${subjects.length} commits: ${subjects.join(' | ')}`));
    const files = (await git(clone, 'ls-files')).split('\n');
    const missing = FILES.filter((f) => !files.includes(f));
    if (!files.some((f) => f.startsWith('brains/'))) missing.push('brains/');
    out.push(result('registry files committed', missing.length === 0, `missing: ${missing.join(', ')} (found ${files.join(', ')})`));
    const workflow = await readFile(join(clone, '.github', 'workflows', 'registry.yml'), 'utf8').catch(() => '');
    const pin = `brain-mesh-ai-workspace@${ctx.version}`;
    out.push(result('workflow names the version', workflow.includes(pin), `.github/workflows/registry.yml does not contain ${pin}`));

    // the repo settings, read back from GitHub
    const settings = (await ghJson(ctx, `repos/${repo}`)) as { allow_auto_merge?: boolean; delete_branch_on_merge?: boolean };
    out.push(result('auto-merge on', settings.allow_auto_merge === true, `allow_auto_merge is ${settings.allow_auto_merge}`));
    out.push(result('delete branch on merge on', settings.delete_branch_on_merge === true, `delete_branch_on_merge is ${settings.delete_branch_on_merge}`));
    out.push(await rulesetCheck(ctx, repo));

    // mesh.yaml records the registry, committed and pushed to the workspace's remote
    const mesh = parseYaml(await readFile(join(root, 'mesh.yaml'), 'utf8').catch(() => '')) as { registry?: string } | null;
    out.push(result('mesh.yaml registry', mesh?.registry === url, `mesh.yaml registry is ${JSON.stringify(mesh?.registry)}`));
    const dirty = (await statusOf(root)).split('\n').filter((l) => /mesh\.yaml$/.test(l));
    out.push(result('mesh.yaml committed', dirty.length === 0, `git status shows ${dirty.join(', ')}`));
    const head = await headOf(root);
    const remote = (await git(root, 'ls-remote', 'origin', 'refs/heads/main').catch(() => '')).split(/\s/)[0] ?? '';
    out.push(result('mesh.yaml pushed', head !== '' && head === remote, `origin main is ${remote.slice(0, 7) || '(none)'}, HEAD is ${head.slice(0, 7)}`));

    // the same command on the now non-empty repo refuses
    const again = await ctx.bm(['registry', 'new', url, '--json'], root);
    out.push(result('second registry new refused', again.env.error?.code === 'E_REMOTE_NOT_EMPTY', `second registry new gave ${JSON.stringify(again.env.error ?? again.env.data)}`));
    return out;
  },
});
