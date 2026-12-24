import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { lt } from 'semver';
import type { CommandDef } from '../main.js';
import { packageVersion } from '../meta.js';
import { relationProblemsText, undoBrainPaths, upgradeBrainOnDisk } from '../brain/upgrade.js';
import { brainChanges } from '../contribute/gate.js';
import { git, gitOk } from '../git.js';
import { CliError, ErrorCode, ExitCode, type Warning } from '../output.js';
import { packageCore, readAgents, readSkills, type CoreSource } from '../render/core.js';
import { mergeJson, readRecord, renderWorkspace } from '../render/workspace.js';
import { SUPPORTED_SCHEMA } from '../schemas/brain.js';
import { unifiedDiff } from '../upgrade/diff.js';
import { overrideChanges, type OverrideChange } from '../upgrade/overrides.js';
import { findWorkspaceRoot } from '../workspace/find.js';
import { readMesh, setPin } from '../workspace/mesh-edit.js';
import { assertConfigClean, assertGitIdentity, commitPaths, headPin, pullPush, WORKSPACE_CONFIG } from '../workspace/repo.js';

/** The template files a user may edit by hand (spec 4): kept unless accepted. */
const SEEDS = ['.gitattributes', 'brains/.obsidian/app.json'] as const;

export interface UpgradeData {
  from: string;
  to: string;
  /** False when the workspace was already on `to` (the run only re-rendered). */
  upgraded: boolean;
  written: string[];
  removed: string[];
  /** Managed files edited by hand: replaced; the diff shows what was lost. */
  overwritten: { path: string; diff: string }[];
  seeds: { path: string; status: 'written' | 'updated' | 'accepted' | 'kept'; diff: string }[];
  overrides: OverrideChange[];
  /** The personal brain's schema move (Decision 13); null when it was already current. */
  brainUpgrade: { from: number; to: number } | null;
  commit: string | null;
  pushed: boolean;
  dryRun: boolean;
}

const npx = (v: string) => `npx -y brain-mesh-ai-workspace@${v}`;

function text(d: UpgradeData): string {
  const n = `${d.written.length} file${d.written.length === 1 ? '' : 's'}`;
  const lines = [
    d.dryRun
      ? `Would upgrade from ${d.from} to ${d.to}: ${n} would be re-rendered; nothing was changed.`
      : d.upgraded
        ? `Upgraded from ${d.from} to ${d.to}: ${n} re-rendered${d.pushed ? ', committed and pushed.' : d.commit !== null ? '; committed locally, not pushed.' : '.'}`
        : `Already on ${d.to}; ${n} re-rendered.`,
  ];
  const section = (title: string, items: { head: string; diff: string }[]) => {
    if (items.length === 0) return;
    lines.push('', `${title}:`);
    for (const i of items) lines.push('', i.head, ...(i.diff === '' ? [] : [i.diff.trimEnd()]));
  };
  if (d.brainUpgrade !== null) {
    lines.push(`${d.dryRun ? 'Would upgrade' : 'Upgraded'} the personal brain from schema ${d.brainUpgrade.from} to ${d.brainUpgrade.to}.`);
  }
  section('Overwritten hand edits (put your own text in .local/)', d.overwritten.map((o) => ({ head: o.path, diff: o.diff })));
  section(
    'Template files',
    d.seeds.map((s) => ({ head: `${s.path} (${s.status}${s.status === 'kept' ? `; run upgrade --accept ${s.path} to take the new one` : ''})`, diff: s.diff })),
  );
  section('Overridden skills and agents (yours stays in use)', d.overrides.map((o) => ({ head: `${o.kind} ${o.name} (${o.status} upstream)`, diff: o.diff })));
  return lines.join('\n');
}

/**
 * `upgrade`: moves the workspace to the running core version (chunk 11 plan). Bumps the pin and
 * re-renders the managed files; user files are untouched, hand-edited template files are kept
 * unless accepted, and every hand edit and changed override is shown as a diff.
 */
export function upgradeCommandFor(deps: { core?: CoreSource; version?: string } = {}): CommandDef {
  return {
    name: 'upgrade',
    description: 'move the workspace to this brain-mesh version: bump the pin, re-render the managed files',
    configure: (cmd) => {
      cmd.option('--to <version>', 'the version to upgrade to; run it as npx -y brain-mesh-ai-workspace@<version> upgrade');
      cmd.option('--accept <path...>', `take the new version of a hand-edited template file (${SEEDS.join(', ')})`);
      cmd.option('--dry-run', 'show what would change and the diffs, change nothing');
    },
    run: async (ctx, _args, opts) => {
      const core = deps.core ?? packageCore();
      const to = deps.version ?? packageVersion();
      const dryRun = opts.dryRun === true;
      const root = await findWorkspaceRoot(ctx.cwd);
      if (root === null) throw new CliError(ErrorCode.NoWorkspace, `no mesh.yaml found in ${ctx.cwd} or any parent folder`, ExitCode.Failure);
      if (typeof opts.to === 'string' && opts.to !== to) {
        throw new CliError(ErrorCode.PinMismatch, `this is brain-mesh ${to}; run ${npx(opts.to)} upgrade`);
      }
      const accept = (Array.isArray(opts.accept) ? opts.accept.map(String) : []).map((p) => p.replace(/\\/g, '/'));
      const bad = accept.find((p) => !(SEEDS as readonly string[]).includes(p));
      if (bad !== undefined) throw new CliError(ErrorCode.Usage, `--accept takes a template file (${SEEDS.join(', ')}), not ${bad}`, ExitCode.Usage);

      // From HEAD: after a failed commit the working copy already holds the new pin.
      const from = (await headPin(root)) ?? (await readMesh(root)).brain_mesh;
      if (lt(to, from)) throw new CliError(ErrorCode.Downgrade, `this workspace is on ${from}, which is newer than ${to}; run ${npx(from)} upgrade or a newer one`);
      if ((await readRecord(root)) === null) {
        throw new CliError(ErrorCode.NoRenderRecord, `.mesh/render.json is missing, so hand edits cannot be found; run ${npx(from)} init first to rebuild it, then upgrade`);
      }
      if (!dryRun) {
        await assertGitIdentity(root);
        await assertConfigClean(root, 'upgrade', { pinOnly: true });
      }

      // Before the render: it overwrites the old core copies under .mesh/ that overrides are compared with.
      const overrides = await overrideChanges(
        root,
        { skills: (await readSkills(core.skillsDir, 'core')).skills, agents: (await readAgents(core.agentsDir, 'core')).agents },
        { skills: (await readSkills(join(root, '.local', 'skills'), 'local')).skills, agents: (await readAgents(join(root, '.local', 'agents'), 'local')).agents },
      );
      // A dry run of the personal brain first: a type collision fails the command before anything is written.
      // A personal brain that cannot be read is skipped with a warning, so upgrade stays a repair path.
      let personal: { from: number; to: number; files: string[] } = { from: 0, to: 0, files: [] };
      const skipped: Warning[] = [];
      const keys = await relationProblemsText(root, 'personal', SUPPORTED_SCHEMA).catch(() => null);
      try {
        if (keys !== null) {
          skipped.push({ code: 'W_BRAIN_UPGRADE_SKIPPED', message: `the personal brain ${dryRun ? 'would not be' : 'was not'} upgraded: on schema 3 these frontmatter keys must be relative links to .md notes: ${keys}; rename or fix them, then run upgrade again` });
        } else personal = await upgradeBrainOnDisk(root, 'personal', SUPPORTED_SCHEMA, { write: false });
      } catch (err) {
        // A CliError other than these (a type collision, usage) stops the command; anything else, such as a file
        // system error or an unparseable type definition, skips the personal brain so the workspace upgrade still goes through.
        if (err instanceof CliError && err.code !== ErrorCode.NotABrain && err.code !== ErrorCode.UnknownBrain && err.code !== ErrorCode.TypeParseError) throw err;
        const reason = (err instanceof Error ? err.message : String(err)).trim().split('\n')[0]!;
        skipped.push({ code: 'W_BRAIN_UPGRADE_SKIPPED', message: `the personal brain was not upgraded: ${reason}; run brain-mesh doctor personal` });
      }
      // Decided before anything is written, and in a dry run too. Anything under the personal brain counts, not only
      // the planned files: a regenerated notes/README.md would link to an uncommitted note and push that link. The inbox
      // (raw captures) and daily/ are listed in no generated file.
      if (personal.files.length > 0) {
        const dirty = await gitOk(root, ['status', '--porcelain', '-z', '--untracked-files=all', '--', 'brains/personal', ':(exclude)brains/personal/inbox', ':(exclude)brains/personal/daily']);
        if (dirty !== '') {
          const files = dirty.split(String.fromCharCode(0)).filter((e) => e.length > 3).map((e) => e.slice(3));
          skipped.push({ code: 'W_BRAIN_UPGRADE_SKIPPED', message: `the personal brain ${dryRun ? 'would not be' : 'was not'} upgraded: ${files.join(', ')} have uncommitted changes; commit them, then run upgrade again` });
          personal = { ...personal, files: [] };
        }
      }
      const r = await renderWorkspace(root, { core, pin: to, write: !dryRun, seeds: { accept: new Set(accept) } });
      const warnings: Warning[] = [...r.warnings, ...skipped];
      const overwritten: UpgradeData['overwritten'] = [];
      const seeds: UpgradeData['seeds'] = [];
      for (const c of r.changes) {
        if (c.kind === 'managed' && c.handEdited) {
          overwritten.push({ path: c.path, diff: await unifiedDiff(c.path, c.before, c.after) });
          warnings.push({ code: 'W_HAND_EDIT_OVERWRITTEN', message: `${c.path} was edited by hand and ${dryRun ? 'would be' : 'was'} re-rendered; the diff shows the edit. Put your own text in .local/ instead` });
        }
        if (c.kind === 'seed') {
          seeds.push({ path: c.path, status: c.status, diff: await unifiedDiff(c.path, c.before, c.after) });
          if (c.status === 'kept') warnings.push({ code: 'W_SEED_KEPT', message: `${c.path} was edited by hand, so the new version was not written; run upgrade --accept ${c.path} to take it` });
        }
      }
      for (const o of overrides) {
        warnings.push({ code: 'W_OVERRIDE_UPSTREAM', message: `your .local ${o.kind} ${o.name} overrides a core ${o.kind} that ${o.status === 'new' ? 'is new in' : 'changed in'} ${to}; the diff shows the core change` });
      }

      const data: UpgradeData = { from, to, upgraded: from !== to, written: r.written, removed: r.removed, overwritten, seeds, overrides, brainUpgrade: personal.files.length > 0 ? { from: personal.from, to: personal.to } : null, commit: null, pushed: false, dryRun };
      if (!dryRun) {
        if (from !== to) await setPin(root, to);
        // Only the template files written now: a kept or Obsidian-rewritten app.json is the user's, not the team's.
        const seedsWritten = seeds.filter((s) => s.status !== 'kept' && r.written.includes(s.path)).map((s) => s.path);
        // A seed an earlier, failed run wrote is unchanged now, so not in r.written: it still goes in when the file is
        // exactly the seed the record names. A user's own edit or an Obsidian rewrite doesn't match, and stays out.
        // An accepted app.json is the merge, not the seed: it goes in when it is exactly what --accept makes of the
        // committed file, and the record says the new seed was taken.
        const lfText = (b: Buffer | string) => b.toString().replace(/\r\n/g, '\n').replace(/\n+$/, '');
        const sha = (t: string) => createHash('sha256').update(Buffer.from(t, 'utf8')).digest('hex');
        for (const path of SEEDS) {
          if (seedsWritten.includes(path)) continue;
          const entry = r.record.files.find((f) => f.path === path && f.kind === 'seed');
          const file = await readFile(join(root, ...path.split('/'))).catch(() => null);
          if (entry === undefined || file === null) continue;
          if (sha(file.toString('utf8').replace(/\r\n/g, '\n')) === entry.sha256) {
            seedsWritten.push(path);
            continue;
          }
          if (path !== 'brains/.obsidian/app.json') continue;
          const seed = await readFile(join(core.templatesDir, 'workspace', 'obsidian-app.json'), 'utf8').catch(() => null);
          const head = await git(root, ['show', `HEAD:${path}`]);
          if (seed === null || head.exitCode !== 0 || sha(seed.replace(/\r\n/g, '\n')) !== entry.sha256) continue;
          const merged = lfText(mergeJson(head.stdout, seed));
          if (lfText(file) === merged && merged !== lfText(head.stdout)) seedsWritten.push(path);
        }
        try {
          data.commit = await commitPaths(root, [...WORKSPACE_CONFIG, ...seedsWritten], `Upgrade brain-mesh from ${from} to ${to}`);
        } catch (err) {
          if (!(err instanceof CliError)) throw err;
          throw new CliError(err.code, `${err.message}; the upgrade to ${to} is written but not committed: fix the problem and run upgrade again`, err.exitCode);
        }
        const paths = personal.files.map((f) => `brains/personal/${f}`);
        if (paths.length > 0) {
          // What was already changed under the personal brain (inbox and daily notes may be): the undo must leave it alone.
          const prefix = 'brains/personal/';
          const personalChanges = async () => (await brainChanges(root)).filter((f) => f.startsWith(prefix)).map((f) => f.slice(prefix.length));
          const before: Set<string> | null = await personalChanges().then((f) => new Set(f), () => null);
          try {
            const done = await upgradeBrainOnDisk(root, 'personal', SUPPORTED_SCHEMA, { write: true });
            await commitPaths(root, done.files.map((f) => `brains/personal/${f}`), `Upgrade personal brain schema from ${done.from} to ${done.to}`);
          } catch (err) {
            // Put the personal brain back as it was and still push the workspace commit.
            let undone = false;
            if (before !== null) {
              try {
                await undoBrainPaths(join(root, 'brains', 'personal'), (await personalChanges()).filter((f) => !before.has(f)));
                undone = true;
              } catch {
                undone = false;
              }
            }
            const reason = (err instanceof Error ? err.message : String(err)).trim();
            warnings.push({
              code: 'W_BRAIN_UPGRADE_SKIPPED',
              message: undone
                ? `the personal brain was not upgraded: ${reason}; its files were put back, fix the problem and run upgrade again`
                : `the personal brain was not upgraded: ${reason}; it may be half-upgraded, check git status in brains/personal/`,
            });
            data.brainUpgrade = null;
          }
        }
        const sync = await pullPush(root);
        data.pushed = sync.pushed;
        warnings.push(...sync.warnings);
      }
      return { data, text: text(data), warnings };
    },
  };
}
