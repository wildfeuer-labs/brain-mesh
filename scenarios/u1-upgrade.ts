import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { lt } from 'semver';
import type { CheckResult } from './lib/checks.js';
import { scenario } from './lib/scenario.js';
import { git, headOf, listFiles, npxBm, previousVersion, SetupError, statusOf, step } from './lib/workspace.js';

/** The `sync` guard (W_PIN_CHANGED) exists from this version on. */
const GUARD_SINCE = '0.1.0-alpha.6';
/** What an upgrade may commit without `--accept`. */
const COMMITTED = ['mesh.yaml', 'AGENTS.md', '.gitignore', '.gitattributes'];
const APP_JSON = 'brains/.obsidian/app.json';
const HAND_EDIT_KEY = 'scenarioRunnerEdit';

const result = (name: string, ok: boolean, detail: string): CheckResult => ({ name, ok, detail: ok ? '' : detail });
/** Like `result`, but the detail stays on a pass (says which branch applied). */
const described = (name: string, ok: boolean, detail: string): CheckResult => ({ name, ok, detail });
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fwd = (p: string) => p.replace(/\\/g, '/');

/** Digest of every ignored, untracked file (the rendered skills and the like): equal before and after means nothing was rendered. */
async function ignoredDigest(root: string): Promise<string> {
  const names = (await git(root, 'ls-files', '-o', '-i', '--exclude-standard')).split('\n').filter((n) => n !== '').sort();
  const h = createHash('sha1');
  for (const n of names) h.update(`${n}\0`).update(await readFile(join(root, n)).catch(() => ''));
  return h.digest('hex');
}

/** Digest of every file under `<root>/<dir>` (git-ignored ones too); '' when the folder is missing. */
async function folderDigest(root: string, dir: string, skip?: string): Promise<string> {
  const names = (await listFiles(root)).filter((n) => n.startsWith(`${dir}/`) && (skip === undefined || !n.startsWith(`${skip}/`)));
  const h = createHash('sha1');
  for (const n of names) h.update(`${n}\0`).update(await readFile(join(root, n)).catch(() => ''));
  return names.length === 0 ? '' : h.digest('hex');
}
const GUARDED = ['.local', 'tools', 'brains'];

/**
 * Problems of the commits an upgrade made (oldest first): the workspace's config files, then, only when the
 * personal brain moved to a newer schema (`brainUpgraded`), a commit with nothing outside that brain.
 */
export function upgradeCommitProblems(commits: { files: string[] }[], brainUpgraded: boolean): string[] {
  const want = brainUpgraded ? 2 : 1;
  if (commits.length !== want) return [`expected ${want} commit${want === 1 ? '' : 's'}, found ${commits.length}`];
  const [config, brain] = commits;
  const problems: string[] = [];
  if (!config!.files.includes('mesh.yaml')) problems.push('commit 1 did not change mesh.yaml');
  for (const f of config!.files) if (!COMMITTED.includes(f)) problems.push(`commit 1 changed ${f}`);
  for (const f of brain?.files ?? []) if (!f.startsWith('brains/personal/')) problems.push(`commit 2 changed ${f}`);
  return problems;
}

export default scenario({
  id: 'U1',
  title: 'Upgrade a workspace from the previous version',
  group: 'upgrade',
  agent: false,
  // the loop snapshots ctx.ws.root before the steps; the real folders are made beside it
  setup: async (ctx) => {
    await mkdir(ctx.ws.root, { recursive: true });
    await git(ctx.ws.root, 'init', '-q', '-b', 'main');
  },
  steps: async (ctx) => {
    const old = await previousVersion(ctx.exec, ctx.version).catch((e: unknown) => {
      throw new SetupError(message(e));
    });
    if (old === null) return [result('no earlier published version', false, `no published version of brain-mesh-ai-workspace is below ${ctx.version}`)];
    const oldBm = npxBm(ctx.exec, old);
    const root = join(ctx.attemptDir, 'upgraded workspace');
    const bare = join(ctx.attemptDir, 'remote.git');
    const second = join(ctx.attemptDir, 'second clone');
    const withGuard = !lt(old, GUARD_SINCE);
    const out: CheckResult[] = [];

    // a workspace made by the old version, its app.json edited by hand (Obsidian adds its own keys), pushed
    try {
      await mkdir(root, { recursive: true });
      await mkdir(bare, { recursive: true });
      await git(bare, 'init', '--bare', '-q', '-b', 'main');
      await step(oldBm, root, ['init', '--remote', fwd(bare)]);
      const appJson = join(root, ...APP_JSON.split('/'));
      const app = await readFile(appJson, 'utf8').then((t) => JSON.parse(t) as Record<string, unknown>, () => ({}));
      await mkdir(join(appJson, '..'), { recursive: true });
      await writeFile(appJson, JSON.stringify({ ...app, [HAND_EDIT_KEY]: true }, null, 2) + '\n');
      await git(root, 'add', '-A');
      await git(root, 'commit', '-q', '--no-verify', '-m', 'Edit app.json by hand');
      await git(root, 'push', '-q');
      if (withGuard) await git(ctx.attemptDir, 'clone', '-q', bare, second);
    } catch (e) {
      throw e instanceof SetupError ? e : new SetupError(`old workspace (${old}): ${message(e)}`);
    }

    // step 1: the dry run lists, diffs and changes nothing
    const headBefore = await headOf(root);
    // baselines before the dry run, so its own writes show too: whole folders, and brains/ without brains/personal
    const digests = (skipPersonal: boolean) => Promise.all(GUARDED.map((d) => folderDigest(root, d, skipPersonal && d === 'brains' ? 'brains/personal' : undefined)));
    const baseline = { full: await digests(false), withoutPersonal: await digests(true) };
    const dry = await ctx.bm(['upgrade', '--dry-run', '--json'], root);
    const dd = dry.env.data;
    // an upgrade that moves the personal brain's schema rewrites brains/personal on purpose; the other brains must still stay
    const skipPersonal = dd?.brainUpgrade != null;
    out.push(result('dry run ok', dry.env.ok && dd?.dryRun === true, `upgrade --dry-run: ${JSON.stringify(dry.env.error ?? dry.stdout.slice(0, 300))}`));
    out.push(result('dry run lists re-rendered files', Array.isArray(dd?.written) && dd.written.length > 0, `written: ${JSON.stringify(dd?.written)}`));
    // `kept` with a diff when the template's app.json changed upstream; when it did not, upgrade leaves the file out and the edit just stays
    const kept = (dd?.seeds ?? []).find((s: { path: string }) => s.path === APP_JSON);
    const appJson = join(root, ...APP_JSON.split('/'));
    const edited = async () => (await readFile(appJson, 'utf8').catch(() => '')).includes(HAND_EDIT_KEY);
    const hasSeeds = Array.isArray(dd?.seeds);
    const keptWithDiff = kept !== undefined && kept.status === 'kept' && String(kept.diff).trim() !== '';
    const unchangedUpstream = hasSeeds && kept === undefined && (await edited());
    const appDetail = !dry.env.ok
      ? 'the dry run itself failed'
      : !hasSeeds
        ? 'the dry run reported no seeds array'
        : keptWithDiff
          ? 'app.json kept with diff'
          : unchangedUpstream
            ? 'app.json not in seeds (template unchanged); edit intact'
            : kept === undefined
              ? 'app.json not in seeds, but the hand edit is gone'
              : `app.json seed is ${kept.status}${String(kept.diff).trim() === '' ? ' with no diff' : ''}`;
    out.push(described('dry run keeps the hand-edited app.json', keptWithDiff || unchangedUpstream, appDetail));
    const dryStatus = await statusOf(root);
    out.push(result('dry run changes nothing', dryStatus.trim() === '' && (await headOf(root)) === headBefore, `status after the dry run: ${dryStatus.trim().slice(0, 300) || '(clean)'}; HEAD moved: ${(await headOf(root)) !== headBefore}`));

    // step 2: the upgrade
    const up = await ctx.bm(['upgrade', '--json'], root);
    const ud = up.env.data;
    out.push(result('upgrade ok', up.env.ok && ud?.upgraded === true && ud?.to === ctx.version, `upgrade: ${JSON.stringify(up.env.error ?? { from: ud?.from, to: ud?.to, upgraded: ud?.upgraded })}`));
    out.push(result('upgrade keeps the hand-edited app.json', await edited(), 'the hand edit of app.json is gone after the upgrade'));
    out.push(result('upgrade committed and pushed', typeof ud?.commit === 'string' && ud.pushed === true, `commit ${ud?.commit}, pushed ${ud?.pushed}`));
    const mesh = await readFile(join(root, 'mesh.yaml'), 'utf8');
    const pin = /^brain_mesh:\s*["']?([^"'\s]+)/m.exec(mesh)?.[1];
    out.push(result('pin bumped', pin === ctx.version, `mesh.yaml pins ${pin} (expected ${ctx.version})`));

    // step 3: what the commits hold, and what stayed as it was
    const commits: { files: string[] }[] = [];
    for (const sha of (await git(root, 'rev-list', '--reverse', `${headBefore}..HEAD`)).split('\n').filter((l) => l !== '')) {
      commits.push({ files: (await git(root, 'show', '--name-only', '--format=', sha)).split('\n').filter((f) => f !== '') });
    }
    const wrong = upgradeCommitProblems(commits, ud?.brainUpgrade != null);
    out.push(result('commits hold only the config files and the personal schema upgrade', wrong.length === 0, `${wrong.join('; ')}; commits: ${commits.map((c) => c.files.join(', ')).join(' | ')}`));
    const status = await statusOf(root);
    out.push(result('git status clean', status.trim() === '', `git status shows: ${status.trim().slice(0, 300)}`));
    const guardedBefore = skipPersonal ? baseline.withoutPersonal : baseline.full;
    const guardedAfter = await digests(skipPersonal);
    const changed = GUARDED.filter((_, i) => guardedAfter[i] !== guardedBefore[i]);
    const form = skipPersonal ? 'brains/ without brains/personal (the dry run predicted a personal-brain upgrade)' : 'brains/';
    const guardedName = skipPersonal ? '.local, tools and brains (brains/personal skipped) unchanged' : '.local, tools and brains unchanged';
    out.push(described(guardedName, changed.length === 0, `compared .local, tools and ${form}; ${changed.length === 0 ? 'unchanged' : `changed between before the dry run and after the upgrade: ${changed.join(', ')}`}`));
    const remote = await git(bare, 'rev-parse', 'refs/heads/main');
    out.push(result('upgrade reached the remote', remote === (await headOf(root)), `remote main ${remote}, local ${await headOf(root)}`));

    // step 4: the second clone, still on the old pin
    if (!withGuard) {
      out.push(result(`second clone skipped: ${old} is before ${GUARD_SINCE}`, true, ''));
      return out;
    }
    const digest = await ignoredDigest(second);
    const sync = await oldBm(['sync', '--json'], second);
    const codes = (sync.env.warnings ?? []).map((w) => w.code);
    out.push(result('old sync warns W_PIN_CHANGED', sync.env.ok && codes.includes('W_PIN_CHANGED'), `sync (${old}): ${JSON.stringify(sync.env.error ?? codes)}`));
    out.push(result('old sync renders nothing', (await ignoredDigest(second)) === digest, 'the ignored (rendered) files changed during sync'));
    const init = await ctx.bm(['init', '--json'], second);
    out.push(result('new init restores', init.env.ok && init.env.data?.mode === 'restore', `init: ${JSON.stringify(init.env.error ?? init.env.data?.mode)}`));
    const status2 = await statusOf(second);
    out.push(result('second clone git status clean', status2.trim() === '', `git status shows: ${status2.trim().slice(0, 300)}`));
    return out;
  },
});
