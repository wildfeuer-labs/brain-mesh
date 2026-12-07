import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { CheckResult } from './lib/checks.js';
import type { Ctx } from './lib/scenario.js';
import { scenario } from './lib/scenario.js';
import { git, SetupError, step } from './lib/workspace.js';

const DESCRIPTION = 'Scratch brain for the mount checks.';

const result = (name: string, ok: boolean, detail: string): CheckResult => ({ name, ok, detail: ok ? '' : detail });
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Commit subjects on GitHub, newest first (`gh api`). */
async function remoteSubjects(ctx: Ctx, repo: string): Promise<string[]> {
  const r = await ctx.exec('gh', ['api', `repos/${repo}/commits?per_page=10`, '--jq', '.[].commit.message | split("\n")[0]']);
  if (r.code !== 0) throw new Error(`gh api commits of ${repo} failed: ${r.stderr.trim()}`);
  return r.stdout.split('\n').map((l) => l.trim()).filter((l) => l !== '');
}

export default scenario({
  id: 'M1',
  title: 'Mount a real shared brain read-only',
  group: 'mounts',
  agent: false,
  // scenarios.md Mounts: a scratch workspace made by the version under test, in a folder with a space
  setup: async (ctx) => {
    await mkdir(ctx.ws.root, { recursive: true });
    try {
      await ctx.scratch.record(ctx.names.mounts);
      await step(ctx.bm, ctx.ws.root, ['init', '--name', ctx.names.mounts.split('/')[1]!]);
    } catch (e) {
      throw e instanceof SetupError ? e : new SetupError(`workspace: ${message(e)}`);
    }
  },
  steps: async (ctx) => {
    const out: CheckResult[] = [];
    const root = ctx.ws.root;
    const repo = ctx.names.dogfood;
    const id = repo.split('/')[1]!;
    const url = `https://github.com/${repo}.git`;
    const dir = join(root, 'brains', id);
    await ctx.scratch.create(repo, 'private');

    // step 1: brain new pushes one commit with the shared template
    const created = await ctx.bm(['brain', 'new', url, '--description', DESCRIPTION, '--json'], root);
    out.push(result('brain new ok', created.env.ok && created.env.data?.pushed === true, `brain new: ${JSON.stringify(created.env.error ?? created.env.data)}`));
    const commits = await remoteSubjects(ctx, repo);
    out.push(result('one commit on GitHub', commits.length === 1, `${repo} has ${commits.length} commits: ${commits.join(' | ')}`));
    const files = (await git(dir, 'ls-files').catch(() => '')).split('\n');
    const template = ['brain.yaml', 'AGENTS.md'].filter((f) => !files.includes(f));
    out.push(result('template committed', template.length === 0, `missing from the first commit: ${template.join(', ')} (found ${files.join(', ')})`));

    // step 2: unmount, then mount it back as read
    const un = await ctx.bm(['unmount', id, '--json'], root);
    out.push(result('unmount ok', un.env.ok, `unmount: ${JSON.stringify(un.env.error)}`));
    const mounted = await ctx.bm(['mount', url, '--json'], root);
    out.push(result('mount ok', mounted.env.ok, `mount: ${JSON.stringify(mounted.env.error)}`));
    out.push(result('mount mode read', mounted.env.data?.mode === 'read', `mode was ${mounted.env.data?.mode}`));
    const cloned = await git(dir, 'rev-parse', '--git-dir').then(() => true, () => false);
    out.push(result('brains folder exists', cloned, `brains/${id}/ is no git clone`));
    const subjects = await remoteSubjects(ctx, ctx.names.mounts);
    out.push(result('mount commit on GitHub', subjects[0] === `Mount ${id} (read)`, `newest commit on ${ctx.names.mounts} is "${subjects[0]}"`));

    // step 3: mounts and doctor
    const mounts = await ctx.bm(['mounts', '--json'], root);
    const row = (mounts.env.data?.brains ?? []).find((b: { id: string }) => b.id === id);
    out.push(
      result(
        'mounts lists it published and cloned',
        row?.published === true && row?.cloned === true && row?.description === DESCRIPTION,
        row ? `found ${JSON.stringify(row)}` : `${id} is not in mounts: ${mounts.stdout.slice(0, 300)}`,
      ),
    );
    const doctor = await ctx.bm(['doctor', '--json'], root);
    const errors = doctor.env.data?.counts?.errors;
    out.push(result('doctor errors 0', errors === 0, `doctor reported ${errors === undefined ? JSON.stringify(doctor.env.error ?? doctor.stdout.slice(0, 300)) : `${errors} errors`}`));

    return out;
  },
});
