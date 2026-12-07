import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { CheckResult } from './lib/checks.js';
import { scenario } from './lib/scenario.js';
import { git, SetupError, statusOf } from './lib/workspace.js';

const SKILLS = ['ask', 'capture', 'contribute', 'ingest', 'define-type'];

const result = (name: string, ok: boolean, detail: string): CheckResult => ({ name, ok, detail: ok ? '' : detail });
const exists = (p: string) => stat(p).then(() => true, () => false);

export default scenario({
  id: 'M2',
  title: 'Restore the workspace in a second folder',
  group: 'mounts',
  agent: false,
  after: 'M1',
  // the loop snapshots ctx.ws.root before the steps; the real folders are made beside it
  setup: async (ctx) => {
    await mkdir(ctx.ws.root, { recursive: true });
    await git(ctx.ws.root, 'init', '-q', '-b', 'main');
  },
  steps: async (ctx) => {
    const out: CheckResult[] = [];
    // a new folder with a space, next to M1's workspace
    const clone = join(ctx.attemptDir, 'second clone');
    const url = `https://github.com/${ctx.names.mounts}.git`;
    try {
      await git(ctx.attemptDir, 'clone', '-q', url, clone);
    } catch (e) {
      throw new SetupError(`git clone ${url} failed: ${e instanceof Error ? e.message : String(e)}`);
    }

    const init = await ctx.bm(['init', '--json'], clone);
    const data = init.env.data;
    out.push(result('init ok', init.env.ok, `init: ${JSON.stringify(init.env.error ?? init.stdout.slice(0, 300))}`));
    out.push(result('init mode restore', data?.mode === 'restore', `mode was ${data?.mode}`));
    const mounts: { id: string; status: string }[] = data?.sync?.mounts ?? [];
    const notCloned = mounts.filter((m) => m.status !== 'cloned');
    out.push(
      result(
        'every mount cloned',
        mounts.length > 0 && notCloned.length === 0,
        mounts.length === 0 ? 'init reported no mounts' : `not cloned: ${notCloned.map((m) => `${m.id} ${m.status}`).join(', ')}`,
      ),
    );

    const doctor = await ctx.bm(['doctor', '--json'], clone);
    const errors = doctor.env.data?.counts?.errors;
    out.push(result('doctor errors 0', errors === 0, `doctor reported ${errors === undefined ? JSON.stringify(doctor.env.error ?? doctor.stdout.slice(0, 300)) : `${errors} errors`}`));
    const status = await statusOf(clone);
    out.push(result('git status clean', status.trim() === '', `git status shows: ${status.trim().slice(0, 300)}`));

    const missing: string[] = [];
    for (const s of SKILLS) if (!(await exists(join(clone, '.claude', 'skills', s, 'SKILL.md')))) missing.push(`.claude/skills/${s}/SKILL.md`);
    if (!(await exists(join(clone, 'brains', '.obsidian')))) missing.push('brains/.obsidian/');
    out.push(result('skills and vault folder exist', missing.length === 0, `missing: ${missing.join(', ')}`));
    return out;
  },
});
