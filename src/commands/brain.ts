import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { gt, valid } from 'semver';
import { relationProblemsText, undoFailedUpgrade, upgradeBrainOnDisk } from '../brain/upgrade.js';
import { assertGate, brainChanges, hasLocalCommits } from '../contribute/gate.js';
import { contributePr } from '../contribute/pr.js';
import { prSlug } from '../contribute/slug.js';
import { git, gitOk, pushFailure } from '../git.js';
import type { Host } from '../host/host.js';
import type { CommandDef } from '../main.js';
import { packageVersion } from '../meta.js';
import { assertFreeId, brainIdOf, removeOrSay } from '../mount/clone.js';
import { checkPushRights } from '../mount/rights.js';
import { CliError, ErrorCode, ExitCode, type Warning } from '../output.js';
import { brainFiles, sharedManifest } from '../render/brain.js';
import { renderWorkspace } from '../render/workspace.js';
import { SharedBrainManifestSchema, SUPPORTED_SCHEMA } from '../schemas/brain.js';
import { BrainId } from '../schemas/common.js';
import { findWorkspaceRoot } from '../workspace/find.js';
import { editMesh, readMesh } from '../workspace/mesh-edit.js';
import { assertConfigClean, assertEmptyRemote, assertGitIdentity } from '../workspace/repo.js';
import { absoluteUrl, isNetworkUrl, repoNameFromUrl } from '../workspace/url.js';
import { assertOnMain, commitDirect } from './commit.js';
import { record, renderingWorkspaceRoot } from './mount.js';

const firstLine = (s: string) => s.trim().split('\n')[0]!.trim();
const RIGHTS_HINT = 'a shared brain needs a repo you can push to; ask its owner for write access';

/** `brain new` takes a URL when it looks like one: a network URL, a path, or a name ending in `.git`. */
const looksLikeUrl = (arg: string) => isNetworkUrl(arg) || /[/\\]/.test(arg) || arg.endsWith('.git');

/** Pushes `main` of the brain in `dir` to a new `origin` at `url` and makes it track `origin/main`. */
async function pushToOrigin(dir: string, url: string): Promise<void> {
  await gitOk(dir, ['remote', 'add', 'origin', url]);
  const push = await git(dir, ['push', '-q', '-u', 'origin', 'main'], { network: true });
  if (push.exitCode !== 0) {
    await git(dir, ['remote', 'remove', 'origin']);
    throw new CliError(ErrorCode.Git, `the push to ${url} failed: ${pushFailure(push.stderr)}`);
  }
  // A clone gets origin/HEAD from the remote; a pushed brain has to set it, or sync's branch check never fires.
  await git(dir, ['remote', 'set-head', 'origin', 'main']);
}

export interface BrainNewData {
  id: string;
  url: string | null;
  mode: 'contribute';
  path: string;
  published: boolean;
  commit: string | null;
  pushed: boolean;
}

/** `brain new <url-or-id>`: a new shared brain, pushed to an empty repo or kept local until `brain publish`. */
export function brainNewCommand(deps: { host: Host }): CommandDef {
  return {
    name: 'brain new',
    description: 'create a shared brain, in an empty repo or locally, and mount it to contribute',
    configure: (cmd) => {
      cmd.argument('<url-or-id>', 'clone URL of an empty repo, or the id of a brain to keep local for now');
      cmd.requiredOption('--description <text>', 'what the brain is for (one sentence)');
      cmd.option('--owner <owner>', 'accountable owner, @login or @org/team (default: you)');
      cmd.option('--name <title>', 'display name (default: the id)');
    },
    run: async (ctx, args, opts) => {
      const arg = args[0]!;
      const url = looksLikeUrl(arg) ? absoluteUrl(arg, ctx.cwd) : null;
      let id: string;
      if (url !== null) id = brainIdOf(url);
      else if (BrainId.safeParse(arg).success) id = arg;
      else throw new CliError(ErrorCode.Usage, `${arg} is not a brain id: use lowercase kebab-case, e.g. brain-ideas`, ExitCode.Usage);

      const root = await renderingWorkspaceRoot(ctx.cwd);
      const mesh = await readMesh(root);
      if (mesh.mounts.some((m) => m.id === id)) throw new CliError(ErrorCode.MountExists, `${id} is already mounted`);
      await assertFreeId(root, id);
      const manifest = sharedManifest({
        id,
        name: typeof opts.name === 'string' ? opts.name : id,
        description: String(opts.description),
        owner: typeof opts.owner === 'string' ? opts.owner : `@${mesh.user}`,
      });
      const valid = SharedBrainManifestSchema.safeParse(manifest);
      if (!valid.success) {
        const issue = valid.error.issues[0];
        const field = String(issue?.path[0] ?? 'brain.yaml');
        const flag = field === 'owner' ? '--owner (@login or @org/team)' : field === 'name' ? '--name' : field === 'description' ? '--description' : field;
        throw new CliError(ErrorCode.Usage, `${flag} is not valid for brain.yaml: ${issue?.message ?? 'does not match the schema'}`, ExitCode.Usage);
      }
      await assertGitIdentity(root);
      await assertConfigClean(root, 'brain new');
      const warnings: Warning[] = [];
      if (url !== null) {
        await checkPushRights(deps.host, url, warnings, RIGHTS_HINT);
        await assertEmptyRemote(root, url, 'brain new');
      }

      const dir = join(root, 'brains', id);
      let pushed = false;
      const meshBefore = await readFile(join(root, 'mesh.yaml'));
      try {
        for (const [rel, text] of brainFiles(manifest)) {
          const abs = join(dir, ...rel.split('/'));
          await mkdir(dirname(abs), { recursive: true });
          await writeFile(abs, text, { encoding: 'utf8', flag: 'wx' });
        }
        await gitOk(dir, ['init', '-q', '-b', 'main']);
        await gitOk(dir, ['add', '-A']);
        await gitOk(dir, ['-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', `Create brain ${id}`]);
        if (url !== null) {
          await pushToOrigin(dir, url);
          pushed = true;
        }
        await editMesh(root, (ms) => [...ms, url === null ? { id, mode: 'contribute' } : { id, url, mode: 'contribute' }]);
        warnings.push(...(await renderWorkspace(root)).warnings);
      } catch (err) {
        await writeFile(join(root, 'mesh.yaml'), meshBefore).catch(() => undefined); // the original bytes, so a hand-formatted file stays as it was
        const left = await removeOrSay(dir, `brains/${id}/`, err);
        if (!pushed) throw left;
        // The brain is already on the remote: say how to get it back.
        const hint = `; ${url} already holds the brain: run brain-mesh mount ${url} --mode contribute`;
        throw left instanceof CliError ? new CliError(left.code, left.message + hint, left.exitCode) : new CliError(ErrorCode.Internal, (left instanceof Error ? firstLine(left.message) : String(left)) + hint);
      }
      const r = await record(root, `Create brain ${id}`);
      warnings.push(...r.warnings);
      const data: BrainNewData = { id, url, mode: 'contribute', path: `brains/${id}`, published: url !== null, commit: r.commit, pushed: r.pushed };
      const where = url === null ? 'locally; run brain-mesh brain publish to share it' : `and pushed it to ${url}`;
      return { data, text: `Created the shared brain ${id} at brains/${id}/ ${where}.`, warnings };
    },
  };
}

/** `brain publish <id> <git-url>`: pushes a local brain to an empty repo and records its url. */
export function brainPublishCommand(deps: { host: Host }): CommandDef {
  return {
    name: 'brain publish',
    description: 'push a brain made with brain new <id> to an empty repo and record its url',
    configure: (cmd) => {
      cmd.argument('<id>', 'id of the unpublished brain');
      cmd.argument('<git-url>', 'clone URL of an empty repo named like the brain');
    },
    run: async (ctx, args) => {
      const [id, rawUrl] = args as [string, string];
      const url = absoluteUrl(rawUrl, ctx.cwd);
      const root = await renderingWorkspaceRoot(ctx.cwd);
      const mount = (await readMesh(root)).mounts.find((m) => m.id === id);
      if (mount === undefined) throw new CliError(ErrorCode.UnknownBrain, `unknown brain: ${id} is not a mount in mesh.yaml`, ExitCode.Usage);
      if (mount.url !== undefined) throw new CliError(ErrorCode.AlreadyPublished, `${id} is already published at ${mount.url}`);
      const name = repoNameFromUrl(url);
      if (name !== id) throw new CliError(ErrorCode.RepoName, `the repo name must be the brain id ${id}, not ${name ?? '(none)'}; a shared brain's id is its repo name`);
      const dir = join(root, 'brains', id);
      if (!(await exists(join(dir, '.git')))) throw new CliError(ErrorCode.Git, `brains/${id}/ is missing or not a git clone; run brain-mesh sync`);
      if ((await git(dir, ['rev-parse', '--verify', '-q', 'refs/heads/main'])).exitCode !== 0) {
        throw new CliError(ErrorCode.Git, `brains/${id}/ has no main branch to publish`);
      }
      await assertGitIdentity(root);
      await assertConfigClean(root, 'brain publish');
      const warnings: Warning[] = [];
      await checkPushRights(deps.host, url, warnings, RIGHTS_HINT);
      await assertEmptyRemote(root, url, 'brain publish');

      await pushToOrigin(dir, url);
      await editMesh(root, (ms) => ms.map((m) => (m.id === id ? { ...m, url } : m)));
      warnings.push(...(await renderWorkspace(root)).warnings);
      const r = await record(root, `Publish brain ${id}`);
      warnings.push(...r.warnings);
      const data = { id, url, commit: r.commit, pushed: r.pushed };
      return { data, text: `Published ${id} to ${url}.`, warnings };
    },
  };
}

export interface BrainUpgradeData {
  id: string;
  from: number;
  to: number;
  upgraded: boolean;
  /** Brain-relative paths the upgrade changes (or would change, for `--dry-run`). */
  files: string[];
  route: 'direct' | 'pr' | null;
  pr: { number: number; url: string } | null;
  /** True when an upgrade pull request for this brain is already open: `pr` names it and nothing was changed. */
  pending: boolean;
  dryRun: boolean;
}

const exists = (p: string) => stat(p).then(() => true, () => false);

function upgradeText(d: BrainUpgradeData, commit: string | null): string {
  if (d.pending) return `${d.id} already has an open upgrade pull request: ${d.pr?.url}. Once it is merged, run brain-mesh sync.`;
  if (!d.upgraded) return `${d.id} is already on schema ${d.to}.`;
  if (d.dryRun) return `Would upgrade ${d.id} from schema ${d.from} to ${d.to}: ${d.files.length} file${d.files.length === 1 ? '' : 's'} (${d.route}).`;
  const sha = commit === null ? 'no commit' : commit.slice(0, 7);
  return `Upgraded ${d.id} from schema ${d.from} to ${d.to}: ${d.pr !== null ? d.pr.url : sha}.`;
}

/**
 * The open upgrade pull request of the brain cloned in `dir`: one from any contributor's
 * `mesh/<user>/<slug>` branch (or `-2`, `-3`, ...) for `message`; null when there is none or the
 * remote can't be read (the PR step then reports that).
 */
async function openUpgradePr(dir: string, host: Host, url: string, message: string): Promise<{ number: number; url: string } | null> {
  const repo = host.repoOf(url);
  if (repo === null) return null;
  const slug = prSlug(message);
  const heads = await git(dir, ['ls-remote', '--heads', 'origin', `mesh/*/${slug}*`], { network: true });
  if (heads.exitCode !== 0) return null;
  const ours = new RegExp(`^mesh/[^/]+/${slug}(-\\d+)?$`);
  for (const line of heads.stdout.split('\n')) {
    const head = line.split('\t')[1]?.replace(/^refs\/heads\//, '') ?? '';
    if (!ours.test(head)) continue;
    const pr = await host.findPullRequest(repo, head);
    if (pr !== null) return { number: Number(/\/pull\/(\d+)$/.exec(pr)?.[1] ?? 0), url: pr };
  }
  return null;
}

/**
 * A published brain's CI installs the core npm tags `latest`. When this core is newer than that, the brain's
 * CI cannot read the new schema yet, so merging the upgrade PR now would fail every later PR's check.
 */
async function ciBehindWarnings(host: Host, target: number): Promise<Warning[]> {
  const latest = await host.latestCoreVersion();
  const mine = packageVersion();
  if (latest === null || valid(latest) === null || !gt(mine, latest)) return [];
  return [
    {
      code: 'W_CORE_NOT_LATEST',
      message: `brain-mesh ${mine} is not on npm latest yet (latest is ${latest}); the brain's CI installs latest and fails its doctor check on schema ${target} until ${mine} or newer is promoted to latest, so merge the upgrade PR after that`,
    },
  ];
}

/** `brain upgrade <id>`: moves a shared brain to a newer schema and sends the change by its route of spec 7.2. */
export function brainUpgradeCommand(deps: { host: Host }): CommandDef {
  return {
    name: 'brain upgrade',
    description: "upgrade a shared brain to a newer schema: a direct commit when unpublished, a pull request when published",
    configure: (cmd) => {
      cmd.argument('<id>', 'id of the shared brain');
      cmd.option('--to <schema>', `schema to upgrade to (default: ${SUPPORTED_SCHEMA}, the newest this core supports)`);
      cmd.option('--dry-run', 'list the files the upgrade changes, change nothing');
    },
    run: async (ctx, args, opts) => {
      const id = args[0]!;
      let to = SUPPORTED_SCHEMA;
      if (opts.to !== undefined) {
        if (!/^[1-9]\d*$/.test(String(opts.to))) throw new CliError(ErrorCode.Usage, `--to needs a positive whole number, not ${String(opts.to)}`, ExitCode.Usage);
        to = Number(opts.to);
      }
      const root = await findWorkspaceRoot(ctx.cwd);
      if (root === null) {
        throw new CliError(ErrorCode.NoWorkspace, `no mesh.yaml found in ${ctx.cwd} or any parent folder`, ExitCode.Failure);
      }
      if (id === 'personal') throw new CliError(ErrorCode.Usage, 'the personal brain is upgraded by brain-mesh upgrade', ExitCode.Usage);
      const mesh = await readMesh(root);
      const mount = mesh.mounts.find((m) => m.id === id);
      if (mount === undefined) throw new CliError(ErrorCode.UnknownBrain, `unknown brain: ${id} is not a mount in mesh.yaml`, ExitCode.Usage);
      if (mount.mode === 'read') {
        throw new CliError(ErrorCode.ReadOnly, `${id} is mounted read-only, so nothing is written to it; ask its owner to upgrade it`);
      }
      const dir = join(root, 'brains', id);
      if (!(await exists(join(dir, '.git')))) throw new CliError(ErrorCode.Git, `brains/${id}/ is not a git clone; run brain-mesh sync`);
      const dryRun = opts.dryRun === true;
      if (to > SUPPORTED_SCHEMA) throw new CliError(ErrorCode.Usage, `this core supports brain schema up to ${SUPPORTED_SCHEMA}`, ExitCode.Usage);
      if (!dryRun) await assertGitIdentity(dir);
      if ((await brainChanges(dir)).length > 0) {
        throw new CliError(ErrorCode.MountDirty, `brains/${id}/ has uncommitted changes; run brain-mesh commit ${id} first, then upgrade`);
      }
      if (mount.url !== undefined && (await hasLocalCommits(dir))) {
        throw new CliError(ErrorCode.MountDirty, `brains/${id}/ has commits that are not on origin; run brain-mesh commit ${id} first, then upgrade`);
      }

      // Before anything is written: on schema 3 a relation-named key that is not a relative .md link is an error.
      const keys = await relationProblemsText(root, id, to);
      if (keys !== null) {
        throw new CliError(ErrorCode.TypeCollision, `brain ${id} cannot move to schema 3: these frontmatter keys must be relative links to .md notes: ${keys}; rename or fix them first`);
      }

      const route = mount.url === undefined ? 'direct' : 'pr';
      // Before the write, and in a dry run: the direct commit would refuse anyway, after the files were written.
      if (mount.url === undefined) await assertOnMain(dir, id);
      if (dryRun) {
        const { from, to: target, files } = await upgradeBrainOnDisk(root, id, to, { write: false });
        const data: BrainUpgradeData = { id, from, to: target, upgraded: files.length > 0, files, route: files.length > 0 ? route : null, pr: null, pending: false, dryRun };
        const warnings = route === 'pr' && files.length > 0 ? await ciBehindWarnings(deps.host, target) : [];
        return { data, text: upgradeText(data, null), ...(warnings.length > 0 ? { warnings } : {}) };
      }

      const message = (from: number, target: number) => `Upgrade brain schema from ${from} to ${target}`;
      if (mount.url !== undefined) {
        // A rerun before the upgrade PR is merged would open a second one; name the open one instead.
        const { from, to: target, files } = await upgradeBrainOnDisk(root, id, to, { write: false });
        const open = files.length === 0 ? null : await openUpgradePr(dir, deps.host, mount.url, message(from, target));
        if (open !== null) {
          const data: BrainUpgradeData = { id, from, to: target, upgraded: false, files: [], route: 'pr', pr: open, pending: true, dryRun };
          return { data, text: upgradeText(data, null) };
        }
      }

      const headBefore = await gitOk(dir, ['rev-parse', 'HEAD']);
      // The tree was clean before the write, so every change in it from here on is the upgrade's; a failure puts those paths back.
      try {
        const { from, to: target, files } = await upgradeBrainOnDisk(root, id, to, { write: true });
        const data: BrainUpgradeData = { id, from, to: target, upgraded: files.length > 0, files, route: files.length > 0 ? route : null, pr: null, pending: false, dryRun };
        if (files.length === 0) return { data, text: upgradeText(data, null) };
        await assertGate(root, id);
        if (mount.url === undefined) {
          const r = await commitDirect(dir, id, files, message(from, target), false);
          return { data, text: upgradeText(data, r.commit) };
        }
        const body = `Brains on schema ${target} need brain-mesh ${packageVersion()} or newer; every contributor has to upgrade before working in this brain.`;
        const { warnings, ...r } = await contributePr({ root, id, url: mount.url, user: mesh.user, message: message(from, target), body, host: deps.host, dryRun: false });
        const done: BrainUpgradeData = { ...data, files: r.files, pr: r.pr };
        return { data: done, text: upgradeText(done, r.commit), warnings: [...warnings, ...(await ciBehindWarnings(deps.host, target))] };
      } catch (err) {
        const note = await undoFailedUpgrade(dir, id, headBefore);
        if (note === '') throw err;
        if (err instanceof CliError) throw new CliError(err.code, `${err.message}${note}`, err.exitCode);
        throw new CliError(ErrorCode.Internal, `${err instanceof Error ? err.message : String(err)}${note}`, ExitCode.Failure);
      }
    },
  };
}
