import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parse as parseYaml } from 'yaml';
import type { CheckResult } from './lib/checks.js';
import { prLinkKey } from './lib/checks.js';
import type { Ctx } from './lib/scenario.js';
import { scenario } from './lib/scenario.js';

/** The R2 merge wait: up to 10 minutes, polling every 15 s. */
const MERGE_WAIT_MS = 10 * 60_000;
const POLL_MS = 15_000;
/** GitHub deletes the head branch shortly after the merge; checked a few times before failing. */
const BRANCH_GONE_TRIES = 4;
const BRANCH_GONE_WAIT_MS = 5_000;

const result = (name: string, ok: boolean, detail: string): CheckResult => ({ name, ok, detail: ok ? '' : detail });

interface Manifest { description?: string; owner?: string }
interface PrView {
  state: string;
  title: string;
  headRefName: string;
  headRefOid: string;
  files: { path: string }[] | null;
  reviews: unknown[] | null;
  statusCheckRollup: { name?: string; context?: string; conclusion?: string; state?: string }[] | null;
  url: string;
}

async function prView(ctx: Ctx, repo: string, n: number, fields: string): Promise<{ view: Partial<PrView> | null; error: string }> {
  const r = await ctx.exec('gh', ['pr', 'view', String(n), '--repo', repo, '--json', fields]);
  if (r.code !== 0) return { view: null, error: r.stderr.trim() || `exit ${r.code}` };
  try {
    return { view: JSON.parse(r.stdout) as Partial<PrView>, error: '' };
  } catch {
    return { view: null, error: `no JSON: ${r.stdout.slice(0, 200)}` };
  }
}

/** Polls the PR until it is merged or closed, or the wait runs out; a timeout is a failing check naming the last state. */
async function waitForMerge(ctx: Ctx, repo: string, n: number): Promise<CheckResult> {
  const name = 'merged within 10 minutes';
  const until = Date.now() + MERGE_WAIT_MS;
  let last = 'not read yet';
  for (;;) {
    const { view, error } = await prView(ctx, repo, n, 'state,headRefName');
    last = view ? `${view.state} (${view.headRefName})` : `gh pr view failed: ${error}`;
    if (view?.state === 'MERGED') return result(name, true, '');
    if (view?.state === 'CLOSED') return result(name, false, `#${n} was closed without a merge`);
    if (Date.now() + POLL_MS > until) return result(name, false, `#${n} not merged after 10 minutes; last seen ${last}`);
    await sleep(POLL_MS);
  }
}

/** `gh api repos/<repo>/branches/<branch>` answers 404 (asked a few times: the delete follows the merge). */
async function branchGone(ctx: Ctx, repo: string, branch: string): Promise<CheckResult> {
  const name = 'head branch deleted';
  let last = '';
  for (let i = 1; i <= BRANCH_GONE_TRIES; i++) {
    const r = await ctx.exec('gh', ['api', `repos/${repo}/branches/${branch}`]);
    if (r.code !== 0 && /HTTP 404|Not Found|Branch not found/i.test(r.stderr)) return result(name, true, '');
    last = r.code === 0 ? `${branch} still exists on ${repo}` : `gh api failed: ${r.stderr.trim()}`;
    if (i < BRANCH_GONE_TRIES) await sleep(BRANCH_GONE_WAIT_MS);
  }
  return result(name, false, last);
}

export default scenario({
  id: 'R2',
  title: 'Register a brain',
  group: 'registry',
  agent: false,
  after: 'R1a',
  steps: async (ctx) => {
    const out: CheckResult[] = [];
    const root = ctx.ws.root;
    const repo = ctx.names.registry;
    const id = ctx.sandbox;
    const branch = `mesh/${ctx.login}/register-${id}`;
    const brainUrl = `https://github.com/${ctx.names.sandbox}.git`;
    const manifest = parseYaml(await readFile(join(root, 'brains', id, 'brain.yaml'), 'utf8')) as Manifest;

    const reg = await ctx.bm(['register', id, '--json'], root);
    out.push(result('register ok', reg.env.ok && reg.env.data?.status === 'opened', `register: ${JSON.stringify(reg.env.error ?? reg.env.data)}`));
    const n = reg.env.data?.pr?.number;
    if (typeof n !== 'number') {
      out.push(result('register opened a PR', false, `no PR number in ${JSON.stringify(reg.env.data?.pr)}`));
      return out;
    }
    if (typeof reg.env.data?.pr?.url === 'string') ctx.vars[prLinkKey(repo, n)] = reg.env.data.pr.url;

    // the PR as opened: title, head branch, only the entry file
    const opened = await prView(ctx, repo, n, 'title,headRefName,headRefOid,files');
    const pr = opened.view;
    if (!pr) {
      out.push(result('PR readable', false, `gh pr view ${n}: ${opened.error}`));
      return out;
    }
    out.push(result('PR title', pr.title === `Register ${id}`, `title is ${JSON.stringify(pr.title)}`));
    out.push(result('PR head branch', pr.headRefName === branch, `head is ${pr.headRefName}, expected ${branch}`));
    const files = (pr.files ?? []).map((f) => f.path);
    out.push(result('PR adds only the entry', files.length === 1 && files[0] === `brains/${id}.yaml`, `files: ${files.join(', ') || '(none)'}`));

    // the entry, read at the PR's head commit (still there after the branch is deleted)
    const raw = await ctx.exec('gh', ['api', '-H', 'Accept: application/vnd.github.raw', `repos/${repo}/contents/brains/${id}.yaml?ref=${pr.headRefOid}`]);
    const entry = raw.code === 0 ? (parseYaml(raw.stdout) as { url?: string; description?: string; owner?: string } | null) : null;
    const wrong: string[] = [];
    if (!entry) wrong.push(`could not read brains/${id}.yaml: ${raw.stderr.trim()}`);
    else {
      if (entry.url !== brainUrl) wrong.push(`url ${JSON.stringify(entry.url)}, expected ${brainUrl}`);
      if (entry.description !== manifest.description) wrong.push(`description ${JSON.stringify(entry.description)}, brain.yaml has ${JSON.stringify(manifest.description)}`);
      if (entry.owner !== manifest.owner) wrong.push(`owner ${JSON.stringify(entry.owner)}, brain.yaml has ${JSON.stringify(manifest.owner)}`);
    }
    out.push(result('entry has the URL, description and owner', wrong.length === 0, wrong.join('; ')));

    // the registry's own workflow checks and merges it, with no review
    const merged = await waitForMerge(ctx, repo, n);
    out.push(merged);
    if (merged.ok) {
      const after = (await prView(ctx, repo, n, 'reviews,statusCheckRollup')).view;
      const checks = after?.statusCheckRollup ?? [];
      const check = checks.find((c) => (c.name ?? c.context) === 'check');
      out.push(result('check passed', check?.conclusion === 'SUCCESS', check ? `check concluded ${check.conclusion ?? check.state}` : `no check run; runs: ${checks.map((c) => c.name ?? c.context).join(', ') || '(none)'}`));
      out.push(result('merged without a review', (after?.reviews ?? []).length === 0, `${(after?.reviews ?? []).length} reviews`));
      out.push(await branchGone(ctx, repo, branch));
    }

    // a second register finds the entry
    const again = await ctx.bm(['register', id, '--json'], root);
    out.push(result('second register says registered', again.env.ok && again.env.data?.status === 'registered', `second register: ${JSON.stringify(again.env.error ?? again.env.data)}`));
    return out;
  },
});
