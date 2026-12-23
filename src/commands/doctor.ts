import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { sortFindings, type Finding } from '../doctor/finding.js';
import { fixGenerated, fixLinks, type FixedFile } from '../doctor/fix.js';
import { hostChecks } from '../doctor/host-checks.js';
import { runChecks } from '../doctor/run.js';
import type { Host } from '../host/host.js';
import type { CommandDef } from '../main.js';
import { CliError, ErrorCode, ExitCode, type Warning } from '../output.js';
import { findWorkspaceRoot } from '../workspace/find.js';
import { loadBrainRepo, loadWorkspace, type WorkspaceModel } from '../workspace/load.js';

export interface DoctorData {
  root: string;
  /** Ids of the brains checked; just the named one when filtered. */
  brains: string[];
  findings: Finding[];
  counts: { errors: number; warnings: number };
  /** Files `--fix` wrote; empty without `--fix`. */
  fixed: FixedFile[];
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** `fixed <path> (<code>)`, with the old and new value of every change in a note. */
function fixedLine(f: FixedFile): string {
  const changes = (f.changes ?? []).map((c) => `${c.field} ${c.from} → ${c.to}`).join(', ');
  return `fixed ${f.path} (${f.code})${changes === '' ? '' : `: ${changes}`}`;
}

function render(data: DoctorData): string {
  const n = data.brains.length;
  const lines = data.fixed.map(fixedLine);
  if (data.findings.length === 0) {
    lines.push(`doctor: no problems in ${plural(n, 'brain')}`);
    return lines.join('\n');
  }
  for (const f of data.findings) {
    const where = f.path === null ? '(workspace)' : f.line === undefined ? f.path : `${f.path}:${f.line}`;
    lines.push(`${where}  ${f.severity}  ${f.code}  ${f.message}`);
  }
  lines.push(`doctor: ${plural(data.counts.errors, 'error')}, ${plural(data.counts.warnings, 'warning')} in ${plural(n, 'brain')}`);
  return lines.join('\n');
}

/** `brains/<id>/x` becomes `x` and `brains/<id>` becomes `.`; any other path stays. */
function repoRelative(path: string | null, id: string): string | null {
  if (path === null) return null;
  const base = `brains/${id}`;
  if (path === base) return '.';
  return path.startsWith(`${base}/`) ? path.slice(base.length + 1) : path;
}

/** `doctor --ci`: the brain repo in `cwd`, no workspace and no host. */
async function ciRun(cwd: string, args: readonly string[], opts: Record<string, unknown>) {
  if (args.length > 0 || opts.fix === true) {
    throw new CliError(ErrorCode.Usage, '--ci checks the brain in this folder; it takes no brain and no --fix', ExitCode.Usage);
  }
  const hasManifest = await stat(join(cwd, 'brain.yaml')).then((s) => s.isFile(), () => false);
  if (!hasManifest) {
    throw new CliError(ErrorCode.NotABrain, `no brain.yaml in ${cwd}; run doctor --ci at the root of a brain repo`, ExitCode.Failure);
  }
  const ws = await loadBrainRepo(cwd);
  const id = ws.brains[0]!.id;
  const findings = sortFindings(runChecks(ws).map((f) => ({ ...f, path: repoRelative(f.path, id) })));
  const errors = findings.filter((f) => f.severity === 'error').length;
  const data: DoctorData = {
    root: cwd,
    brains: [id],
    findings,
    counts: { errors, warnings: findings.filter((f) => f.severity === 'warning').length },
    fixed: [],
  };
  const skipped: Warning = { code: 'W_NETWORK_SKIPPED', message: 'owner and push-rights checks skipped: --ci' };
  return { data, text: render(data), warnings: [...ws.warnings, skipped], exitCode: errors > 0 ? ExitCode.Failure : ExitCode.Ok };
}

/** `doctor`: offline checks, then owner validity and push rights through `deps.host` (spec 8). */
export function doctorCommand(deps: { host: Host }): CommandDef {
  return {
    name: 'doctor',
    description: 'check brains for broken links, structure and policy problems',
    configure: (cmd) => {
      cmd.argument('[brain]', 'check only this brain');
      cmd.option('--fix', 'regenerate out-of-date generated content and repair moved relation targets');
      cmd.option('--offline', 'skip checks that need the network');
      cmd.option('--ci', 'check the brain repo in this folder, without a workspace; for CI');
    },
    run: async (ctx, args, opts) => {
      if (opts.ci === true) return ciRun(ctx.cwd, args, opts);
      const root = await findWorkspaceRoot(ctx.cwd);
      if (root === null) {
        throw new CliError(ErrorCode.NoWorkspace, `no mesh.yaml found in ${ctx.cwd} or any parent folder`, ExitCode.Failure);
      }
      let ws = await loadWorkspace(root);
      const only = args[0];
      if (only !== undefined && !ws.brains.some((b) => b.id === only) && !ws.missing.includes(only)) {
        const why = ws.meshError !== null ? ' (mesh.yaml is invalid, so only the personal brain can be checked)' : '';
        throw new CliError(ErrorCode.UnknownBrain, `unknown brain: ${only}${why}`, ExitCode.Usage);
      }
      let fixed: FixedFile[] = [];
      let fixWarnings: Warning[] = [];
      if (opts.fix === true) {
        // Links first: a repaired target can change what is generated.
        const links = await fixLinks(ws, only);
        // A refused write can mean a note changed since it was read: don't generate from the old text.
        if (links.fixed.length > 0 || links.warnings.length > 0) ws = await loadWorkspace(root);
        const generated = await fixGenerated(ws, only);
        if (generated.fixed.length > 0) ws = await loadWorkspace(root);
        fixed = [...links.fixed, ...generated.fixed];
        fixWarnings = [...links.warnings, ...generated.warnings];
      }
      const net = await hostChecks(ws, deps.host, { ...(only === undefined ? {} : { brain: only }), offline: opts.offline === true });
      const findings = sortFindings([...runChecks(ws, only), ...net.findings]);
      const errors = findings.filter((f) => f.severity === 'error').length;
      const data: DoctorData = {
        root,
        brains: only === undefined ? ws.brains.map((b) => b.id) : [only],
        findings,
        counts: { errors, warnings: findings.filter((f) => f.severity === 'warning').length },
        fixed,
      };
      return { data, text: render(data), warnings: [...fixWarnings, ...ws.warnings, ...net.warnings], exitCode: errors > 0 ? ExitCode.Failure : ExitCode.Ok };
    },
  };
}
