import { randomUUID } from 'node:crypto';
import { access, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { assertBaseAllowed } from './args.js';
import { ClaudeAuthError, isAuthFailure, leaks, runTurn, type Exec, type InitInfo } from './claude.js';
import { allowedTools } from './tools.js';
import { personalSetup, type Bm } from './workspace.js';

/** A check before the run failed; the message says how to fix it. Nothing has been created yet. */
export class PreflightError extends Error {
  override name = 'PreflightError';
}

const ORG = 'wildfeuer-labs';
const TEAM = 'brain-sandbox-writers';
const SCOPES = ['repo', 'delete_repo', 'read:org'] as const;

/** What the shielding probe saw: the init event of one shielded turn and the workspace's own skills and agents. */
export interface ProbeResult { init: InitInfo | null; skills: string[]; agents: string[]; error?: string | null }

export interface PreflightOptions {
  version: string;
  /** The base folder run folders go in (`--base` or the default). */
  base: string;
  /** This run's folder; the probe runs in `<runDir>/preflight`. */
  runDir: string;
  probe: (dir: string) => Promise<ProbeResult>;
  /** Whether a file exists; injected so the user-level CLAUDE.md check is testable. */
  exists?: (path: string) => Promise<boolean>;
  home?: string;
  env?: NodeJS.ProcessEnv;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fileExists = (p: string) => access(p).then(() => true, () => false);
const firstLine = (s: string) => s.trim().split(/\r?\n/)[0] ?? '';
const LOGIN_FIX = 'Log in again with claude auth login (or claude setup-token and CLAUDE_CODE_OAUTH_TOKEN for an unattended run), then start the run again.';

/** The `gh auth status` block of the active account (or the only one): login and token scopes. */
function ghAccount(text: string): { login: string; scopes: string[] } | null {
  const blocks = text.split(/(?=Logged in to )/).filter((b) => b.startsWith('Logged in to '));
  const block = blocks.find((b) => /Active account: true/.test(b)) ?? blocks[0];
  const login = block?.match(/^Logged in to \S+ account (\S+)/)?.[1];
  if (!block || !login) return null;
  const scopes = [...(block.match(/Token scopes: (.*)/)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]!);
  return { login, scopes };
}

/**
 * The checks before a run, in order: the version is published, npx runs it, gh is logged in with the scopes
 * the run needs, the login is in the sandbox writers team, Claude Code runs, no user-level CLAUDE.md exists,
 * the base folder is allowed, git has an identity, and a shielded `claude -p` loads nothing user-level.
 * The first failure throws a `PreflightError` with the fix.
 */
export async function preflight(
  exec: Exec,
  o: PreflightOptions,
): Promise<{ login: string; claude: string; gh: string; init: InitInfo }> {
  const pkg = `brain-mesh-ai-workspace@${o.version}`;

  const view = await exec('npm', ['view', pkg, 'version']);
  if (view.code !== 0 || view.stdout.trim() === '') {
    throw new PreflightError(`${pkg} is not published (npm view found nothing). Check the version, or publish it first.`);
  }

  // Not from the repo: inside brain-mesh's own checkout, npx resolves the package to the unlinked local bin.
  const home = o.home ?? homedir();
  const v = await exec('npx', ['-y', pkg, 'version', '--json'], { cwd: home });
  let ran: string | undefined;
  try {
    ran = JSON.parse(v.stdout.trim())?.data?.version;
  } catch {
    ran = undefined;
  }
  if (v.code !== 0 || ran !== o.version) {
    const got = ran ? `it reports ${ran}` : `exit ${v.code}: ${firstLine(v.stderr || v.stdout)}`;
    throw new PreflightError(`npx -y ${pkg} version --json did not run ${o.version} (${got}). Clear the npx cache or check npm.`);
  }

  const ghVersion = await exec('gh', ['--version']);
  if (ghVersion.code !== 0) throw new PreflightError('gh is not installed or not on PATH. Install the GitHub CLI.');
  const auth = await exec('gh', ['auth', 'status']);
  const account = auth.code === 0 ? ghAccount(`${auth.stdout}\n${auth.stderr}`) : null;
  if (!account) throw new PreflightError('gh is not logged in. Run gh auth login.');
  for (const scope of SCOPES) {
    if (!account.scopes.includes(scope)) {
      throw new PreflightError(`The gh token lacks the ${scope} scope. Run gh auth refresh -s ${scope}`);
    }
  }
  const { login } = account;

  const member = await exec('gh', ['api', `orgs/${ORG}/teams/${TEAM}/memberships/${login}`]);
  let state: string | undefined;
  try {
    state = JSON.parse(member.stdout)?.state;
  } catch {
    state = undefined;
  }
  if (member.code !== 0 || state !== 'active') {
    throw new PreflightError(
      `${login} is not an active member of ${ORG}/${TEAM} (${state ?? (firstLine(member.stderr) || `exit ${member.code}`)}). Ask an org owner to add you, and accept the invitation.`,
    );
  }

  const claude = await exec('claude', ['--version']);
  if (claude.code !== 0) throw new PreflightError('claude --version failed. Install Claude Code and log in.');

  const exists = o.exists ?? fileExists;
  const env = o.env ?? process.env;
  const userFiles = [join(home, '.claude', 'CLAUDE.md')];
  if (env.CLAUDE_CONFIG_DIR) userFiles.push(join(env.CLAUDE_CONFIG_DIR, 'CLAUDE.md'));
  for (const f of userFiles) {
    if (await exists(f)) {
      throw new PreflightError(
        `${f} exists: a user-level CLAUDE.md can't be shielded (the stream doesn't show whether it loaded); move it aside for the run.`,
      );
    }
  }

  try {
    assertBaseAllowed(o.base);
  } catch (e) {
    throw new PreflightError(message(e));
  }

  const ident = await exec('git', ['var', 'GIT_AUTHOR_IDENT']);
  if (ident.code !== 0 || ident.stdout.trim() === '') {
    throw new PreflightError('git has no identity. Run git config --global user.name "<name>" and git config --global user.email "<email>".');
  }

  let probed: ProbeResult;
  try {
    probed = await o.probe(join(o.runDir, 'preflight'));
  } catch (e) {
    if (e instanceof ClaudeAuthError) throw new PreflightError(`The shielding probe's claude -p failed: ${firstLine(e.message)} ${LOGIN_FIX}`);
    throw new PreflightError(`The shielding probe failed: ${message(e)}`);
  }
  if (probed.error) {
    const fix = isAuthFailure(probed.error) ? LOGIN_FIX : 'Check that claude -p runs.';
    throw new PreflightError(`The shielding probe's claude -p failed: ${firstLine(probed.error)} ${fix}`);
  }
  if (!probed.init) throw new PreflightError('The shielding probe printed no init event; check that claude -p runs and is logged in.');
  const leaked = leaks(probed.init, probed.skills, probed.agents);
  if (leaked.length) {
    throw new PreflightError(
      `The shielded claude -p loaded user-level: ${leaked.join(', ')}. Turn these off or move them aside for the run.`,
    );
  }

  return { login, claude: firstLine(claude.stdout), gh: firstLine(ghVersion.stdout), init: probed.init };
}

const names = (dir: string, keep: (e: { name: string; isDirectory(): boolean }) => boolean) =>
  readdir(dir, { withFileTypes: true }).then((es) => es.filter(keep).map((e) => e.name), () => [] as string[]);

/**
 * The real probe: the personal setup in `dir`, then one shielded `claude -p "Say ok."` in its workspace,
 * with the workspace's skills (`.claude/skills/*`) and agents (`.claude/agents/*.md`) to tell leaks apart.
 */
export function shieldingProbe(bm: Bm, exec: Exec, version: string, turn: typeof runTurn = runTurn) {
  return async (dir: string): Promise<ProbeResult> => {
    const ws = await personalSetup(bm, dir);
    const r = await turn(exec, {
      cwd: ws.root,
      prompt: 'Say ok.',
      sessionId: randomUUID(),
      first: true,
      tools: allowedTools(version, false),
      logFile: join(dir, 'probe.jsonl'),
    });
    const claudeDir = join(ws.root, '.claude');
    const skills = await names(join(claudeDir, 'skills'), (e) => e.isDirectory());
    const agents = (await names(join(claudeDir, 'agents'), (e) => !e.isDirectory() && e.name.endsWith('.md'))).map((n) =>
      n.slice(0, -'.md'.length),
    );
    return { init: r.init, skills, agents, error: r.error };
  };
}
