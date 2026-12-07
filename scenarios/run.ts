import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertBaseAllowed, defaultBase, parseArgs, resolveSelectors, runStamp, UsageError } from './lib/args.js';
import { grade, realExec, runTurn, type Exec } from './lib/claude.js';
import { cleanup, createScratchRepo, grantTeam, leftovers, Ledger, onInterrupt, scratchNames } from './lib/github.js';
import { chainOrder, runAll } from './lib/loop.js';
import { preflight, PreflightError, shieldingProbe } from './lib/preflight.js';
import { appendRunLog, reportText, runLogRows, type Outcome } from './lib/report.js';
import type { Ctx, Scenario } from './lib/scenario.js';
import { npxBm, personalSetup, publishSandbox, SetupError, sharedSetup, type Bm, type Workspace } from './lib/workspace.js';

const SCENARIOS_DIR = dirname(fileURLToPath(import.meta.url));
const RUN_LOG = join(SCENARIOS_DIR, '..', 'docs', 'scenarios.md');
/** Scenario files run in this order of their first letter, then by file name. */
const GROUP_ORDER = ['p', 'm', 's', 't', 'u', 'r'];
const LEDGER_FILE = 'github-ledger.json';
/** `ctx.vars` key holding the registry chain's shared workspace (JSON `Workspace`). */
const REGISTRY_WS = 'run:registryWs';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const pad = (n: number) => String(n).padStart(2, '0');
const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Memoizes an async step so it runs once per run; a failure is remembered too, so it is not retried. */
function once<T>(f: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | undefined;
  return () => (p ??= f());
}

/** Turns any failure of the runner's own setup into a `SetupError`, which the loop never retries. */
async function setupStep<T>(what: string, f: () => Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    throw e instanceof SetupError ? e : new SetupError(`${what}: ${message(e)}`);
  }
}

const rank = (file: string) => {
  const i = GROUP_ORDER.indexOf(file.charAt(0).toLowerCase());
  return i === -1 ? GROUP_ORDER.length : i;
};

/** `scenarios/*.ts` except run.ts, each default-exporting a Scenario, in group order P, M, S, T, U, R. */
async function loadScenarios(): Promise<Scenario[]> {
  const files = (await readdir(SCENARIOS_DIR, { withFileTypes: true }))
    .filter((e) => e.isFile() && e.name.endsWith('.ts') && e.name !== 'run.ts')
    .map((e) => e.name)
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const out: Scenario[] = [];
  for (const f of files) {
    const s = (await import(pathToFileURL(join(SCENARIOS_DIR, f)).href)).default as Scenario | undefined;
    if (!s || typeof s.id !== 'string') throw new Error(`${f} has no default-exported scenario`);
    out.push(s);
  }
  return out;
}

interface Run { version: string; login: string; stamp: string; runDir: string; ledger: Ledger; exec: Exec; bm: Bm }

/** The loop's `makeCtx`: a fresh attempt folder and the workspace the scenario's group starts from. */
function ctxFactory(r: Run): (s: Scenario, n: number) => Promise<Ctx> {
  const names = scratchNames(r.stamp, r.login);
  const sandbox = names.sandbox.split('/')[1]!;
  const sandboxUrl = `https://github.com/${names.sandbox}.git`;
  const scratch: Ctx['scratch'] = {
    create: (fullName, visibility) => createScratchRepo(r.exec, r.ledger, fullName, visibility),
    record: (fullName) => r.ledger.add(fullName),
  };

  const ensureSandbox = once(() =>
    setupStep('sandbox', async () => {
      await createScratchRepo(r.exec, r.ledger, names.sandbox, 'private');
      await grantTeam(r.exec, names.sandbox);
      await publishSandbox(r.bm, join(r.runDir, 'shared-fixture'), { id: sandbox, url: sandboxUrl });
    }),
  );
  const ensureRegistry = once(() => setupStep('registry repo', () => createScratchRepo(r.exec, r.ledger, names.registry, 'public')));
  /** The registry chain shares one workspace, made once. */
  const registryWs = once(() =>
    setupStep('registry workspace', async () => {
      await ensureSandbox();
      return sharedSetup(r.bm, r.exec, join(r.runDir, 'registry-ws'), { sandboxUrl });
    }),
  );

  return async (s, n) => {
    const attemptDir = join(r.runDir, s.id, `attempt-${n}`);
    await mkdir(attemptDir, { recursive: true });
    const vars: Record<string, string> = {};
    let ws: Workspace;
    switch (s.group) {
      case 'personal':
        ws = await personalSetup(r.bm, attemptDir);
        break;
      case 'shared':
        await ensureSandbox();
        ws = await sharedSetup(r.bm, r.exec, attemptDir, { sandboxUrl });
        break;
      case 'registry':
        await ensureRegistry();
        ws = await registryWs();
        vars[REGISTRY_WS] = JSON.stringify(ws);
        break;
      case 'mounts':
      case 'upgrade':
        ws = { root: join(attemptDir, 'workspace'), bare: '', seedHead: '' };
        break;
    }
    return {
      version: r.version,
      login: r.login,
      today: localDate(new Date()),
      stamp: r.stamp,
      sandbox,
      registryUrl: `https://github.com/${names.registry}.git`,
      names,
      scratch,
      ws,
      attemptDir,
      runDir: r.runDir,
      bm: r.bm,
      exec: r.exec,
      vars,
    };
  };
}

async function cleanupMode(runDir: string): Promise<number> {
  const { deleted, failed } = await cleanup(realExec, new Ledger(join(runDir, LEDGER_FILE)));
  for (const repo of deleted) console.log(`deleted ${repo}`);
  for (const f of failed) console.error(`could not delete ${f.repo}: ${f.error}`);
  return failed.length ? 1 : 0;
}

export async function main(argv: string[]): Promise<number> {
  const t0 = Date.now();
  const args = parseArgs(argv);
  if (args.mode === 'cleanup') return cleanupMode(args.runDir);

  const base = args.base ?? defaultBase(process.env, process.platform, homedir());
  assertBaseAllowed(base);
  const { stamp, folder } = runStamp(new Date());
  const runDir = join(base, folder);
  const exec = realExec;
  const bm = npxBm(exec, args.version);

  console.log(`preflight for ${args.version} ...`);
  const pf = await preflight(exec, { version: args.version, base, runDir, probe: shieldingProbe(bm, exec, args.version) });
  console.log(`preflight ok: ${pf.login}, ${pf.claude}, ${pf.gh}, model ${pf.init.model}`);

  const old = await leftovers(exec, pf.login, stamp);
  if (old.length) {
    console.warn(`warning: scratch repos from earlier runs are still there:`);
    for (const repo of old) console.warn(`  gh repo delete ${repo} --yes`);
  }

  await mkdir(runDir, { recursive: true });
  const ledger = new Ledger(join(runDir, LEDGER_FILE));
  onInterrupt(() => cleanup(exec, ledger));

  const all = await loadScenarios();
  const ids = all.map((s) => s.id);
  const selected = args.only.length ? resolveSelectors(args.only, ids) : ids;
  const { run, asSetup: setupChain } = chainOrder(all, selected);

  let outcomes: Outcome[] = [];
  let deleted: string[] = [];
  let kept: string[] = [];
  try {
    outcomes = await runAll(
      run,
      {
        makeCtx: ctxFactory({ version: args.version, login: pf.login, stamp, runDir, ledger, exec, bm }),
        runTurn,
        grade,
        exec,
        log: (line) => console.log(line),
      },
      setupChain,
    );
  } finally {
    if (args.keep) {
      kept = await ledger.list();
      if (kept.length) console.log('--keep: delete the scratch repos yourself:');
      for (const repo of kept) console.log(`  gh repo delete ${repo} --yes`);
    } else {
      const r = await cleanup(exec, ledger);
      deleted = r.deleted;
      kept = r.failed.map((f) => `${f.repo} (delete failed: ${f.error})`);
    }
  }

  const text = reportText(
    {
      version: args.version,
      claude: pf.claude,
      gh: pf.gh,
      model: pf.init.model,
      init: `clean (no user-level MCP servers, plugins, commands or agents; probe in ${join(runDir, 'preflight')})`,
      ms: Date.now() - t0,
      deleted,
      kept,
    },
    outcomes,
  );
  console.log(`\n${text}`);
  await writeFile(join(runDir, 'report.md'), text);
  const rows = runLogRows(localDate(new Date()), args.version, outcomes);
  if (rows.length) await appendRunLog(RUN_LOG, rows);
  console.log(`run folder: ${runDir}`);

  return outcomes.every((o) => o.verdict === 'pass' || o.verdict === 'partial') ? 0 : 1;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    if (e instanceof UsageError) {
      console.error(e.message);
      process.exitCode = 2;
    } else if (e instanceof PreflightError) {
      console.error(`preflight: ${e.message}`);
      process.exitCode = 3;
    } else {
      console.error(e);
      process.exitCode = 1;
    }
  },
);
