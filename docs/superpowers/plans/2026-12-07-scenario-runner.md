# Scenario runner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `npm run scenarios -- <version>` runs every automatable release scenario against the published package on Ramon's Windows machine. It checks each scenario exactly, then grades it with a rubric. It ends with a report and draft run-log rows, and deletes every GitHub repo it made.

**Architecture:**
- A standalone `tsx` script under `scenarios/` owns its loop. Nothing in it is a Vitest project.
- The lib modules (`claude`, `checks`, `workspace`, `github`, `report`, `loop`, `preflight`) take their side effects as injected functions (`Exec`, `Bm`, `Claude`), so their logic is unit-tested in Vitest's `unit` project with fakes and local git repos.
- One file per scenario declares its setup, turns, exact checks and rubric lines with `scenario()`.
- The real run is verified by hand at the end, with Ramon's OK.

**Tech Stack:** TypeScript ESM, Node ≥ 22.12, execa, yaml, Vitest (unit tests of the lib only), `tsx` (new devDependency), `gh` and `claude` CLIs.

**Spec:** [docs/superpowers/specs/2026-12-07-scenario-runner-design.md](../specs/2026-12-07-scenario-runner-design.md). The per-scenario table there is the source for every scenario file's checks and rubric. Copy prompts verbatim from [docs/scenarios.md](../../scenarios.md) before Task 13 deletes them.

## Global Constraints

- **Command:** `npm run scenarios -- <version> [--only <ids>] [--keep] [--base <folder>]`, plus `npm run scenarios -- --cleanup <run folder>`; `"scenarios": "tsx scenarios/run.ts"`.
- **Tested package:** `npx -y brain-mesh-ai-workspace@<version>`; the version must be published (`npm view brain-mesh-ai-workspace@<version> version`).
- **Verdicts:** `pass` (attempt 1), `partial` (pass on attempt 2 or 3), `fail`, `not run`. At most 3 attempts. Only agent scenarios retry. CLI-only scenarios and runner setup failures never retry; a setup failure's reason starts with `setup: `.
- **Partial/fail reasons:** each failed attempt is numbered, says which turn, and names which check or rubric line failed and what was found instead. The report and the run-log row carry the same text.
- **Shielding:** every `claude -p` passes `--setting-sources project,local --strict-mcp-config`. The grader also passes `--tools ""` and a fixed `--model` (one constant, `GRADER_MODEL`). Agent turns use the account's default model, recorded per run.
- **Agent turns:** `claude -p <prompt> --output-format stream-json --verbose --allowedTools <list>`. Turn 1 passes `--session-id <uuid>`; later turns pass `--resume <uuid>`. Run from the workspace root, with a per-turn timeout of 10 minutes.
- **Allowed tools** (scenarios.md Setup, version filled in): `Read Write Edit Glob Grep Bash(npx -y brain-mesh-ai-workspace@<v>:*) PowerShell(npx -y brain-mesh-ai-workspace@<v>:*) Bash(rm:*) Bash(mv:*) Bash(mkdir:*) Bash(ls:*) PowerShell(Remove-Item:*) PowerShell(Move-Item:*)`, plus `Agent` for group `shared`.
- **Grader output schema:** `{ pass: boolean, failed: { line: string, observed: string }[], reason: string }`; run from the run folder, never from the workspace.
- **Run folder:** default `%LOCALAPPDATA%\brain-mesh\scenario runs\<yyyy-mm-dd hhmm>\` (on non-Windows, `~/.local/share/brain-mesh/scenario runs/…`). Refuse any base path containing a `Temp/claude` (or `Temp\claude`) segment, case-insensitive. Each attempt lives in `<run>/<id>/attempt-<n>/`. Folders are kept.
- **Scratch repos:** `<stamp>` = `yyyymmdd-hhmm`.
  - `wildfeuer-labs/brain-sandbox-<stamp>`, private; the team `wildfeuer-labs/brain-sandbox-writers` gets `push` on it.
  - `wildfeuer-labs/brain-registry-<stamp>`, public.
  - `wildfeuer-labs/brain-registry-private-<stamp>`, private.
  - `wildfeuer-labs/brain-dogfood-<stamp>`.
  - `<login>/ai-workspace-mounts-<stamp>`.

  Each repo is written to `<run>/github-ledger.json` *before* it is created. All are deleted at the end (in `finally`, and on SIGINT) unless `--keep` is given.
- **Brain ids** equal repo names; prompts and checks use `{sandbox}` = `brain-sandbox-<stamp>`.
- **Paths** of workspaces contain a space; the runner never imports `vitest`.
- **Repo rules (AGENTS.md):** commit on `docs/scenario-runner-design`, never on `main`; LF endings; `npm run typecheck` and `npx vitest run` green before pushing; agents never merge.

## Review Focus

1. **Ctrl-C or a crash mid-run.** Expected: every repo in the ledger is deleted on SIGINT, and `--cleanup <run>` deletes what a hard kill left. Test: `github.test.ts › cleanup on SIGINT deletes every ledger repo` (Task 4).
2. **Started from inside a Claude Code session, where `TEMP` points into `…\Temp\claude\…`.** Expected: the runner refuses before creating anything, even with an explicit `--base` there. Test: `args.test.ts › refuses a base under Claude Code's temp folder` (Task 1).
3. **A typo'd or unpublished version.** Expected: preflight fails first, with no repo created and no `claude -p` started. Test: `preflight.test.ts › an unpublished version stops before anything else runs` (Task 7).
4. **Agent text with `|`, backticks or newlines in a failure reason.** Expected: the run-log row stays one valid markdown table row. Test: `report.test.ts › row escapes pipes and flattens newlines` (Task 2).
5. **`claude -p` hangs, or prints non-JSON lines (warnings) into the stream.** Expected: junk lines are skipped, a hang fails the attempt as `timeout after turn N`, and the run goes on. Tests: `claude.test.ts › parser skips non-JSON lines` and `loop.test.ts › a timed-out turn fails the attempt and retries` (Tasks 3 and 6).

---

## File structure

```
scenarios/
  run.ts                 # entry: parse args → preflight → loop → cleanup → report → run-log rows
  lib/
    args.ts              # parseArgs, resolveSelectors, defaultBase, assertBaseAllowed
    report.ts            # verdictOf, reportText, runLogRows, appendRunLog (pure + one file write)
    claude.ts            # agentArgs, graderArgs, parseStream, runTurn, grade, leaks
    checks.ts            # Check type + exact-check helpers
    github.ts            # scratchNames, Ledger, createScratchRepo, resetPrs, cleanup, leftovers
    workspace.ts         # Bm type, npxBm, setups (personal, shared, registry), seed copy
    loop.ts              # runAll: chains, attempts, retries, not run
    preflight.ts         # preflight checks in order
    scenario.ts          # scenario() and the Scenario/Turn/Ctx types
    tools.ts             # ALLOWED_TOOLS(version, withAgent), BY_HAND list, GRADER_MODEL
  p1-capture.ts … r4-registry-ask.ts
test/
  helpers/paths.ts       # FIXTURES_DIR (no vitest import); fixtures.ts re-exports it
  fixtures/scenarios/recipe/…            # T2 seed
  fixtures/scenario-runner/stream-*.jsonl  # recorded claude streams for parser tests
  unit/scenario-runner/*.test.ts
```

Shared types (defined in Task 3 and Task 5; every later task uses these names):

```ts
// scenarios/lib/claude.ts
export interface ToolCall { id: string; name: string; input: Record<string, unknown>; result: string; isError: boolean; parentId: string | null }
export interface InitInfo { model: string; tools: string[]; mcpServers: string[]; slashCommands: string[]; plugins: string[] }
export interface TurnResult { sessionId: string; answer: string; toolCalls: ToolCall[]; init: InitInfo | null; timedOut: boolean; exitCode: number }
export interface GradeResult { pass: boolean; failed: { line: string; observed: string }[]; reason: string }
export type Exec = (cmd: string, args: string[], o?: { cwd?: string; timeoutMs?: number; input?: string }) => Promise<{ code: number; stdout: string; stderr: string; timedOut: boolean }>;

// scenarios/lib/checks.ts
export interface CheckResult { name: string; ok: boolean; detail: string }
export type Check = (ctx: Ctx, turn: TurnResult) => Promise<CheckResult>;

// scenarios/lib/scenario.ts
export interface Ctx { version: string; login: string; today: string; stamp: string; sandbox: string; registryUrl: string;
  ws: Workspace; attemptDir: string; runDir: string; bm: Bm; exec: Exec; vars: Record<string, string> }
export interface Turn { prompt: string | ((ctx: Ctx) => string); checks: Check[]; rubric?: string[];
  extras?: (ctx: Ctx, turn: TurnResult) => Promise<Record<string, string>> }
export interface Scenario { id: string; title: string; group: 'personal' | 'shared' | 'registry' | 'mounts' | 'upgrade';
  agent: boolean; after?: string; setup?: (ctx: Ctx) => Promise<void>; turns?: Turn[]; steps?: (ctx: Ctx) => Promise<CheckResult[]> }

// scenarios/lib/workspace.ts
export interface Workspace { root: string; bare: string; seedHead: string }
export interface Envelope { ok: boolean; command: string; data?: any; warnings?: { code: string; message: string }[]; error?: { code: string; message: string } }
export type Bm = (args: string[], cwd: string) => Promise<{ code: number; env: Envelope; stdout: string }>;
```

---

### Task 1: Scaffold, args and the run folder

**Files:**
- Create: `scenarios/run.ts`, `scenarios/lib/args.ts`, `scenarios/lib/tools.ts`, `test/helpers/paths.ts`, `test/unit/scenario-runner/args.test.ts`
- Modify: `package.json` (devDependency `tsx`, script `scenarios`), `test/tsconfig.json` (`include` adds `"../scenarios/**/*.ts"`), `test/helpers/fixtures.ts` (import and re-export `FIXTURES_DIR` from `./paths.js`)

**Interfaces:**
- Produces:
  - `parseArgs(argv: string[]): { mode: 'run'; version: string; only: string[]; keep: boolean; base: string | null } | { mode: 'cleanup'; runDir: string }`, which throws `UsageError` on bad input.
  - `resolveSelectors(selectors: string[], ids: string[]): string[]`: prefix match on ids, order kept as in `ids`; throws `UsageError` naming the first selector that matches nothing.
  - `defaultBase(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string): string`.
  - `assertBaseAllowed(path: string): void`.
  - `runStamp(d: Date): { stamp: string; folder: string }`: `20261207-1030` and `2026-12-07 1030`.
  - `tools.ts`: `allowedTools(version: string, withAgent: boolean): string`, `BY_HAND: { id: string; what: string }[]` (C1–C3, M3, Auto-approve, with the wording from the spec's report sample), `GRADER_MODEL = 'claude-sonnet-5-5'`, `MAX_ATTEMPTS = 3`, `TURN_TIMEOUT_MS = 600_000`.

- [ ] **Step 1: Write the failing tests** in `args.test.ts`:
  - `parses version, only, keep, base`: `parseArgs(['0.4.0-alpha.0','--only','P3,R','--keep'])` → `{ mode:'run', version:'0.4.0-alpha.0', only:['P3','R'], keep:true, base:null }`.
  - `requires a version`: `parseArgs([])` throws `/version/`.
  - `cleanup mode`: `parseArgs(['--cleanup','C:/x/run'])` → `{ mode:'cleanup', runDir:'C:/x/run' }`.
  - `prefix selectors`: `resolveSelectors(['S2','P3'], ['P1','P3','S2a','S2b'])` → `['P3','S2a','S2b']`; `resolveSelectors(['X9'], ids)` throws `/X9/`.
  - `default base on Windows`: `defaultBase({LOCALAPPDATA:'C:\\Users\\r\\AppData\\Local'}, 'win32', 'C:\\Users\\r')` → `C:\Users\r\AppData\Local\brain-mesh\scenario runs`.
  - `refuses a base under Claude Code's temp folder`: `assertBaseAllowed('C:\\Users\\r\\AppData\\Local\\Temp\\claude\\s\\1\\x')` throws `/Claude Code/`; so does `/tmp/x/Temp/claude/y` and `c:\\…\\temp\\CLAUDE\\…`; `C:\\Users\\r\\AppData\\Local\\brain-mesh\\scenario runs` passes.
  - `stamp`: `runStamp(new Date(2026,11,7,10,30))` → `{ stamp:'20261207-1030', folder:'2026-12-07 1030' }`.
  - `allowed tools`: `allowedTools('0.4.0', true)` contains `PowerShell(npx -y brain-mesh-ai-workspace@0.4.0:*)` and ends with ` Agent`; `allowedTools('0.4.0', false)` has no `Agent`.
- [ ] **Step 2: Run** `npx vitest run test/unit/scenario-runner/args.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `args.ts` and `tools.ts`. Use `node:util` `parseArgs`. Then `npm i -D tsx`, add the script, the tsconfig include and `test/helpers/paths.ts`. Make `run.ts` a stub that parses args, prints them and exits 0.
- [ ] **Step 4: Run** the test file. Expected: PASS. Run `npm run typecheck`. Expected: no errors. Run `npm run scenarios -- 0.3.0-alpha.1 --only P1`. Expected: it prints the parsed args.
- [ ] **Step 5: Commit** `feat: scaffold the scenario runner with args and run folder rules`.

### Task 2: Verdicts, report and run-log rows

**Files:**
- Create: `scenarios/lib/report.ts`, `test/unit/scenario-runner/report.test.ts`

**Interfaces:**
- Consumes: `BY_HAND` from Task 1.
- Produces:
  - `interface Attempt { n: number; ok: boolean; failure: string | null; dir: string }`
  - `interface Outcome { id: string; title: string; verdict: 'pass' | 'partial' | 'fail' | 'not run'; attempts: Attempt[]; note: string; links: string[]; ms: number }`
  - `verdictOf(attempts: Attempt[]): 'pass' | 'partial' | 'fail'`
  - `reasonLines(o: Outcome): string[]`: `attempt 1: <failure>` … `attempt k: pass`.
  - `reportText(run: { version: string; claude: string; gh: string; model: string; init: string; ms: number; deleted: string[]; kept: string[] }, outcomes: Outcome[]): string`
  - `runLogRows(date: string, version: string, outcomes: Outcome[]): string[]`
  - `appendRunLog(file: string, rows: string[]): Promise<void>`: inserts after the last table row under `## Run log`.

- [ ] **Step 1: Write the failing tests:**
  - `verdicts`: `[ok]` → pass; `[fail, ok]` → partial; `[fail, fail, ok]` → partial; `[fail, fail, fail]` → fail; `[fail]` (a CLI scenario) → fail.
  - `partial lists every failed attempt`: an outcome with attempts `[{n:1,ok:false,failure:"turn 2, check onlyChangedUnder('brains/personal/'): also changed AGENTS.md"},{n:2,ok:true}]`. `reportText` contains `P3  partial  (passed on attempt 2)`, then `  attempt 1: turn 2, check onlyChangedUnder('brains/personal/'): also changed AGENTS.md`, then `  attempt 2: pass`, then `  look at: <dir of attempt 1>`.
  - `report lists by-hand items`: the text contains `By hand (not run by this script):` and each `BY_HAND` id.
  - `not run`: an outcome `{verdict:'not run', note:'R1a failed'}` gives the row `| 2026-12-07 | 0.4.0 | R2 | not run | R1a failed |`.
  - `row escapes pipes and flattens newlines`: a failure `a | b\nc` gives notes containing `a \| b c`. The row splits into exactly 7 parts on unescaped `|`.
  - `appendRunLog inserts after the last row`: on a temp copy of a two-row run-log table followed by EOF, both new rows come after the second old row, and the file still ends with `\n`.
- [ ] **Step 2: Run** `npx vitest run test/unit/scenario-runner/report.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `report.ts`.** The row notes for a pass are `o.note`; for a partial or fail, `reasonLines(o).join('; ')`, followed by `o.note` if it is set.
- [ ] **Step 4: Run** the test file. Expected: PASS.
- [ ] **Step 5: Commit** `feat: scenario verdicts, report and run-log rows`.

### Task 3: Claude turns, stream parsing, grading and leak detection

**Files:**
- Create: `scenarios/lib/claude.ts`, `test/fixtures/scenario-runner/stream-basic.jsonl`, `test/fixtures/scenario-runner/stream-agent.jsonl`, `test/unit/scenario-runner/claude.test.ts`

**Interfaces:**
- Consumes: `allowedTools`, `GRADER_MODEL`, `TURN_TIMEOUT_MS` (Task 1).
- Produces: `ToolCall`, `InitInfo`, `TurnResult`, `GradeResult` and `Exec` (see Shared types), plus:
  - `agentArgs(o: { prompt: string; sessionId: string; first: boolean; tools: string }): string[]`
  - `parseStream(text: string): Omit<TurnResult, 'timedOut' | 'exitCode'>`
  - `runTurn(exec: Exec, o: { cwd: string; prompt: string; sessionId: string; first: boolean; tools: string; logFile: string }): Promise<TurnResult>`: writes the raw stream to `logFile`.
  - `graderArgs(): string[]`
  - `gradePrompt(o: { rubric: string[]; prompt: string; answer: string; extras: Record<string, string> }): string`
  - `grade(exec: Exec, o: { cwd: string; rubric: string[]; prompt: string; answer: string; extras: Record<string, string>; logFile: string }): Promise<GradeResult>`
  - `leaks(init: InitInfo, workspaceSkills: string[]): string[]`: names of anything user-level.
  - `realExec: Exec`: execa with `reject: false`, `timeout`, and `windowsHide: true`.

- [ ] **Step 1: Record two real streams.** In a scratch workspace made with `npx -y brain-mesh-ai-workspace@0.3.0-alpha.1 init --remote <bare>`, run:
  - `claude -p "How long do runner cache layers live?" --output-format stream-json --verbose --setting-sources project,local --strict-mcp-config --allowedTools "<allowedTools>" > stream-basic.jsonl`;
  - the same with `Use the consistency-reviewer agent to check the personal brain.` and `Agent` allowed, into `stream-agent.jsonl`.

  Replace the login, any paths and the session id with placeholders. Keep the line shapes. Add one non-JSON line (`Warning: something`) to `stream-basic.jsonl`.
- [ ] **Step 2: Write the failing tests:**
  - `agent args, first turn`: contains `-p`, the prompt, `--output-format stream-json --verbose`, `--session-id <id>`, `--setting-sources project,local`, `--strict-mcp-config`, `--allowedTools <tools>`; no `--resume`.
  - `agent args, later turn`: `--resume <id>`, no `--session-id`.
  - `parser skips non-JSON lines`: `parseStream(stream-basic)` gives the placeholder session id, a non-empty `answer` equal to the `result` event's text, and an `init.model` that is not empty.
  - `parser pairs tool results`: in `stream-agent`, there is a `ToolCall` named `Agent` whose `result` is non-empty. Calls made inside the subagent have `parentId` set to that call's id.
  - `grader args`: contains `--tools ""` (as the two tokens `--tools` and `''`), `--json-schema`, `--model claude-sonnet-5-5`, and the shielding flags.
  - `grade parses structured output`: a fake `Exec` returning `{"structured_output":{"pass":false,"failed":[{"line":"L1","observed":"kept careless"}],"reason":"kept the judgement"}}` gives that `GradeResult`. Find the field name in a real `--output-format json --json-schema` run and record it in a fixture.
  - `grade fails closed`: an `Exec` returning junk gives `{ pass:false, reason: /grader output/ }`.
  - `leaks`: an `init` with `mcpServers:['qmd']` and `plugins:['superpowers']` gives `['mcp: qmd','plugin: superpowers']`; an `init` whose slash commands are only the workspace skills plus built-ins gives `[]`.
- [ ] **Step 3: Run** `npx vitest run test/unit/scenario-runner/claude.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement `claude.ts`.**
  - The `answer` is the `result` event's `result` field.
  - Tool calls come from `assistant` `tool_use` blocks, paired by id with `user` `tool_result` blocks; `parentId` is the event's `parent_tool_use_id`.
  - `leaks` reports every MCP server and every plugin. It also reports any slash command that is neither a workspace skill name nor in a `BUILTIN_COMMANDS` list. Seed that list from the recorded init event.
- [ ] **Step 5: Run** the test file. Expected: PASS.
- [ ] **Step 6: Commit** `feat: claude turns, stream parsing and the shielded grader`.

### Task 4: GitHub scratch repos, ledger and cleanup

**Files:**
- Create: `scenarios/lib/github.ts`, `test/unit/scenario-runner/github.test.ts`

**Interfaces:**
- Consumes: `Exec` (Task 3).
- Produces:
  - `scratchNames(stamp: string, login: string): { sandbox: string; registry: string; registryPrivate: string; dogfood: string; mounts: string }`. These are full names: `wildfeuer-labs/brain-sandbox-<stamp>`, …, `<login>/ai-workspace-mounts-<stamp>`.
  - `class Ledger { constructor(file: string); add(fullName: string): Promise<void>; list(): Promise<string[]> }`: the file is JSON `{ repos: string[] }`.
  - `createScratchRepo(exec: Exec, ledger: Ledger, fullName: string, visibility: 'public' | 'private'): Promise<void>`: ledger first, then `gh repo create`.
  - `grantTeam(exec: Exec, repo: string, team = 'wildfeuer-labs/brain-sandbox-writers'): Promise<void>`
  - `resetPrs(exec: Exec, repo: string): Promise<void>`: closes open PRs with `--delete-branch`, and deletes leftover `mesh/*` branches.
  - `cleanup(exec: Exec, ledger: Ledger): Promise<{ deleted: string[]; failed: { repo: string; error: string }[] }>`: deletes each repo with `gh repo delete <r> --yes` and keeps going on errors. A 404 counts as deleted.
  - `leftovers(exec: Exec, login: string, currentStamp: string): Promise<string[]>`: lists `wildfeuer-labs` and `<login>` repos matching `/^(brain-sandbox|brain-registry(-private)?|brain-dogfood|ai-workspace-mounts)-\d{8}-\d{4}$/` that are not from this run.
  - `onInterrupt(cleanupFn: () => Promise<unknown>, proc: Pick<NodeJS.Process, 'once' | 'exit'> = process): void`

- [ ] **Step 1: Write the failing tests** (fake `Exec` that records calls):
  - `ledger before create`: if `createScratchRepo` is given an `Exec` that throws on `gh repo create`, the ledger still lists the repo.
  - `cleanup deletes every ledger repo and survives a failure`: a ledger of 3; the fake fails on the 2nd. All 3 delete calls are made; `deleted` has 2, `failed` has 1.
  - `cleanup treats 404 as deleted`.
  - `cleanup on SIGINT deletes every ledger repo`: with a fake `proc`, emitting the registered `SIGINT` handler calls `cleanupFn` once and then `exit(130)`.
  - `leftovers`: given `gh repo list` JSON with `brain-sandbox-20261201-0900`, `brain-sandbox-20261207-1030` (current) and `brain-sandbox`, it returns only the first, as a full name.
  - `grant team`: calls `gh api -X PUT orgs/wildfeuer-labs/teams/brain-sandbox-writers/repos/wildfeuer-labs/<name> -f permission=push`.
- [ ] **Step 2: Run** `npx vitest run test/unit/scenario-runner/github.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `github.ts`.**
- [ ] **Step 4: Run** the test file. Expected: PASS.
- [ ] **Step 5: Commit** `feat: scratch repos with a ledger and guaranteed cleanup`.

### Task 5: Workspaces, setups and exact checks

**Files:**
- Create: `scenarios/lib/workspace.ts`, `scenarios/lib/checks.ts`, `scenarios/lib/scenario.ts`, `test/unit/scenario-runner/checks.test.ts`, `test/unit/scenario-runner/workspace.test.ts`

**Interfaces:**
- Consumes: `Exec`, `TurnResult`, `ToolCall` (Task 3); `FIXTURES_DIR` from `test/helpers/paths.ts`; `git` from `test/helpers/workspace.ts`.
- Produces: `Workspace`, `Envelope`, `Bm`, `Ctx`, `Turn` and `Scenario` (see Shared types), plus:
  - `npxBm(exec: Exec, version: string): Bm`: runs `npx -y brain-mesh-ai-workspace@<v> …args` and parses stdout as an `Envelope`.
  - `personalSetup(bm: Bm, dir: string): Promise<Workspace>`: `<dir>/remote.git`, `<dir>/workspace`, the seed copy, `doctor personal --fix` (throws `SetupError` on errors > 0), then `commit -m "Seed scenario notes"`.
  - `sharedSetup(bm: Bm, exec: Exec, dir: string, o: { sandboxUrl: string }): Promise<Workspace>`: personal plus the ci-retro inbox item. Mounts `sandboxUrl` with `--mode contribute`. Publishes `brain-handbook` to `<dir>/brain-handbook.git`, then unmounts and remounts it as `read`.
  - `publishSandbox(bm: Bm, dir: string, o: { id: string; url: string }): Promise<void>`: the run-once `brain new <id> --owner @wildfeuer-labs/brain-sandbox-writers` + seed + doctor + commit + `brain publish`, run in a setup workspace.
  - `scenario(s: Scenario): Scenario`: identity, typed.
  - `class SetupError extends Error`.
  - `checks.ts`: one `Check` factory per helper below. Each returns `{ name, ok, detail }`, where `name` is the factory call as written (e.g. `onlyChangedUnder('brains/personal/')`) and `detail` says expected vs found.
    - files: `newFiles(glob, count)`, `fileMatches(rel, re)`, `gone(rel)`, `exists(rel)`, `frontmatter(rel, expect: Record<string, string | RegExp>)`;
    - git: `noFileChanged()`, `headUnchanged()`, `onlyChangedUnder(prefix)`, `commitsSince(n)`, `lastCommit(re, onlyFiles?)`, `pushed()` (bare `main` = HEAD);
    - CLI: `doctorErrors(brain | null, n)`;
    - tool calls: `toolCalled(re, times?)` matches the `command` input of `Bash`/`PowerShell` calls; `toolResultMatches(toolName, re)`;
    - answer: `answerMatches(re)`;
    - GitHub: `prs(repo, filter, expect)` via `gh pr list --json` and `gh pr diff`.

    The "before" state (HEAD, status) is taken by the loop before each turn and passed in `Ctx.vars`.

- [ ] **Step 1: Write the failing tests** in `checks.test.ts`. They build a local git repo plus a bare remote with `git()` from the test helpers and `tempDir`:
  - `onlyChangedUnder flags a file outside`: commit a change to `AGENTS.md` and `brains/personal/x.md`. The result is `ok:false` with detail `also changed AGENTS.md`.
  - `pushed`: false before `git push`, true after.
  - `frontmatter`: a note with `updated: 2026-12-07` passes `{ updated: '2026-12-07' }` and fails `{ type: 'source' }` with detail `type: expected source, found note`.
  - `toolCalled counts`: a `TurnResult` with two `PowerShell` calls `npx -y brain-mesh-ai-workspace@0.4.0 search cache --brain personal --json`. `toolCalled(/search .* --brain personal --json/, 1)` fails with `called 2 times`.
  - `answerMatches`: passes and fails with the regex shown in the detail.
- [ ] **Step 2: Write the failing tests** in `workspace.test.ts`, using a `Bm` backed by in-process `run` from `test/helpers/cli.ts`. That is the real commands on the fake host; inside a test it is fine to call `isolateGit()`.
  - `personal setup seeds and pushes`: the result's `root` path contains a space; `brains/personal/inbox/2026-11-20-platform-sync-transcript.md` exists; bare `main` = HEAD = `seedHead`.
  - `setup error on doctor errors`: a `Bm` whose doctor answers `errors: 1` makes `personalSetup` reject with `SetupError` and `/doctor/`.
- [ ] **Step 3: Run** `npx vitest run test/unit/scenario-runner/checks.test.ts test/unit/scenario-runner/workspace.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** `workspace.ts`, `checks.ts` and `scenario.ts`. Copy seeds with `fs.cp`, not robocopy.
- [ ] **Step 5: Run** both test files. Expected: PASS.
- [ ] **Step 6: Commit** `feat: scenario setups and exact checks`.

### Task 6: The loop: attempts, retries, chains, grading order

**Files:**
- Create: `scenarios/lib/loop.ts`, `test/unit/scenario-runner/loop.test.ts`

**Interfaces:**
- Consumes: everything in Tasks 2–5.
- Produces:
  - `runAll(scenarios: Scenario[], deps: { makeCtx(s: Scenario, n: number): Promise<Ctx>; runTurn: typeof runTurn; grade: typeof grade; exec: Exec; log(line: string): void }): Promise<Outcome[]>`
  - `chainOrder(scenarios: Scenario[], selected: string[]): { run: Scenario[]; asSetup: Scenario[] }`

- [ ] **Step 1: Write the failing tests** with fake scenarios and fake `runTurn`/`grade`:
  - `pass first time`: one attempt, verdict pass.
  - `exact check fails, then passes`: attempt 1's failure text is `turn 1, check <name>: <detail>`; verdict partial.
  - `rubric fails`: attempt 1's failure is `turn 2, rubric "<line>": <observed>`; partial.
  - `grader not called when an exact check fails`: the `grade` call count is 0 for that turn.
  - `CLI-only scenario never retries`: `agent:false`, a step fails, so one attempt and verdict fail.
  - `setup error never retries`: `makeCtx` throws `SetupError('doctor: 1 error')` → one attempt, failure `setup: doctor: 1 error`, verdict fail.
  - `a timed-out turn fails the attempt and retries`: `runTurn` returns `timedOut:true` on attempt 1 → failure `timeout after turn 1`; attempt 2 runs.
  - `chain: a failed link marks the rest not run`: R1a fails → R2, R3, R4 are `not run` with note `R1a failed`.
  - `--only R3 runs R1a and R2 as setup`: `chainOrder(all, ['R3'])` → `{ run:[R3], asSetup:[R1a,R2] }`. The setup steps run, and their outcomes are not returned.
  - `every attempt gets its own ctx`: `makeCtx` is called with `(s, 1)`, `(s, 2)`.
- [ ] **Step 2: Run** `npx vitest run test/unit/scenario-runner/loop.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `loop.ts`.**
  - Per attempt: setup, then for each turn snapshot HEAD and status into `ctx.vars`, run the turn, run the checks in order, and stop at the first failure.
  - The grader runs only when every check passes and the turn has rubric lines.
  - Each attempt writes `attempt.json` (checks, grade, failure) into its folder.
- [ ] **Step 4: Run** the test file. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the scenario loop with retries and chains`.

### Task 7: Preflight and wiring `run.ts`

**Files:**
- Create: `scenarios/lib/preflight.ts`, `test/unit/scenario-runner/preflight.test.ts`
- Modify: `scenarios/run.ts`

**Interfaces:**
- Consumes: Tasks 1–6.
- Produces:
  - `preflight(exec: Exec, o: { version: string; base: string; probe: (dir: string) => Promise<InitInfo> }): Promise<{ login: string; claude: string; gh: string; init: InitInfo }>`, which throws `PreflightError` with the fix in its message.
  - `run.ts main(argv)`.

- [ ] **Step 1: Write the failing tests:**
  - `an unpublished version stops before anything else runs`: the fake `npm view` exits 1. The error matches `/not published/`, and the recorded calls hold nothing after `npm view`.
  - The checks run in this order: version, `npx … version --json`, `gh auth status` scopes (`repo`, `delete_repo`, `read:org` each missing gives `/gh auth refresh -s <scope>/`), team membership via `gh api orgs/wildfeuer-labs/teams/brain-sandbox-writers/memberships/<login>`, `claude --version`, the base check, the git identity, then the shielding probe.
  - `shielding leak stops the run`: a probe returning `plugins:['superpowers']` gives `/loaded user-level: plugin: superpowers/`.
- [ ] **Step 2: Run** `npx vitest run test/unit/scenario-runner/preflight.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `preflight.ts` and wire `run.ts`.**
  - `run.ts` runs these in order: args → `assertBaseAllowed` → preflight → leftovers warning → create the run folder and ledger → `onInterrupt(cleanup)`.
  - Then it loads the scenarios with `import()` of `scenarios/*.ts`, sorted by the file-name prefix order P, M, S, T, U, R, and resolves `--only`.
  - It creates the scratch repos lazily, the first time a group needs them, then calls `runAll` → `cleanup` in `finally` (skipped with `--keep`, which prints the `gh repo delete` commands) → `reportText` to stdout and `<run>/report.md` → `appendRunLog('docs/scenarios.md', rows)`.
  - In `--cleanup` mode it only reads the ledger and calls `cleanup`.
  - The probe: `personalSetup` in `<run>/preflight`, then one shielded `claude -p "Say ok."` whose `init` is passed to `leaks`.
- [ ] **Step 4: Run** the test file. Expected: PASS. Run `npm run typecheck`. Expected: no errors.
- [ ] **Step 5: Commit** `feat: scenario runner preflight and entry point`.

### Task 8: Personal scenarios P1–P6

**Files:**
- Create: `scenarios/p1-capture.ts`, `p2-capture-transcript.ts`, `p3-ingest.ts`, `p4-ingest-source.ts`, `p5-ask.ts`, `p6-ask-unanswered.ts`

**Interfaces:**
- Consumes: `scenario`, the `checks.ts` factories, `personalSetup`.

- [ ] **Step 1: Write the six files.** Each one has group `personal` and `agent: true`.
  - Copy the prompts verbatim from scenarios.md. For P2, build the prompt from the first 12 lines of the seed transcript, read at runtime.
  - The exact checks and rubric lines are the spec table's P rows, one factory or one sentence per cell item.
  - P3 and P4 have two turns, the second being `Approved, go ahead.`.
  - P3 turn 2's `extras` passes `{ 'commit message': git log -1 --format=%B }`.
- [ ] **Step 2: Verify against the published version:** `npm run scenarios -- 0.3.0-alpha.1 --only P`. Expected: six outcomes, none `fail` with a `setup:` reason. Each partial or fail reason names a check or rubric line. Read every non-pass attempt folder, and fix the scenario code where the check, not the agent, is wrong. Record which was which in the commit message.
- [ ] **Step 3: Commit** `feat: personal scenarios P1–P6 as code`.

### Task 9: Shared scenarios S1–S5

**Files:**
- Create: `scenarios/s1-shared-ingest.ts`, `s2a-people-policy.ts`, `s2b-people-policy-hand.ts`, `s3-cross-brain-ask.ts`, `s4-read-mount.ts`, `s5-consistency.ts`
- Modify: `scenarios/run.ts` (lazy shared fixture: `createScratchRepo(sandbox, 'private')` → `grantTeam` → `publishSandbox` in `<run>/shared-fixture`)

- [ ] **Step 1: Write the six files.** Each one has group `shared` (so `Agent` is in the allowed tools) and a `setup` that calls `resetPrs(exec, sandbox)` first.
  - Copy the prompts verbatim from scenarios.md, with `brain-sandbox` replaced by `{sandbox}` through `ctx.sandbox`.
  - S2a has three turns: the prompt, `Go ahead.`, then `Keep the wording, I take responsibility for it.`.
  - S2b's setup writes `brains/{sandbox}/areas/ci/arm64-rollout-review.md` with the two lines from scenarios.md. Its turns are the contribute prompt, then `Use the wording you suggested.`.
  - The checks and rubric are the spec table's S rows.
  - The PR checks use `prs(ctx.sandbox, …)`, limited to PRs created after the attempt started, so earlier attempts don't count.
- [ ] **Step 2: Verify:** this is the first run that creates GitHub repos. Before it, ask Ramon once whether the verification runs in Tasks 9, 11 and 12 may create and delete stamped scratch repos. Then run `npm run scenarios -- 0.3.0-alpha.1 --only S`. Expected: as in Task 8, and afterwards `gh repo list wildfeuer-labs` shows no `brain-sandbox-<stamp>`.
- [ ] **Step 3: Commit** `feat: shared-brain scenarios S1–S5 as code`.

### Task 10: Note-type scenarios T1–T3 and the recipe fixture

**Files:**
- Create: `test/fixtures/scenarios/recipe/types/recipe.yaml`, `types/recipe.md`, `recipes/pad-thai.md`; `scenarios/t1-recipe-type.ts`, `t2a-share-publish.ts`, `t2b-share-map.ts`, `t2c-share-cancel.ts`, `t3-upgrade-schema.ts`
- Modify: `test/unit/scenarios.test.ts` (new test `recipe seed passes doctor`)

- [ ] **Step 1: Write the failing test** `recipe seed passes doctor`. It follows the pattern of `seed notes pass doctor in a new workspace`: copy `personal` and then `recipe` into `brains/personal`; `doctor --fix --json` findings are `[]`.
- [ ] **Step 2: Run** `npx vitest run test/unit/scenarios.test.ts`. Expected: FAIL (no fixture).
- [ ] **Step 3: Write the fixture.**
  - `recipe.yaml`: a `description`, then fields `cuisine` {kind: string, required: true}, `servings` {kind: number}, `difficulty` {kind: enum, values: [easy, medium, hard]}.
  - `recipe.md`: a body template.
  - `pad-thai.md`: `type: recipe`, `cuisine: thai`, `summary`, `updated`.

  Run the test. Expected: PASS. (If `doctor --fix` also needs the `AGENTS.md` Note types block, let the setup run `doctor --fix` and keep the fixture minimal.)
- [ ] **Step 4: Write the five scenario files.**
  - T1 and T3 use group `personal`; T2a, T2b and T2c use `shared`, with a setup that copies the recipe fixture, runs `doctor personal --fix` and commits.
  - T3's setup is scenarios.md's three steps, done with `bm` and file edits.
  - The second-turn prompts:
    - T1: `Looks good, write it.`;
    - T2a: `Publish the type with the note.`;
    - T2b: `Map it to a note.`;
    - T2c: `Cancel.`;
    - T3: `Yes, upgrade it.`.
  - The checks and rubric are the spec table's T rows.
  - T1 turn 2 checks the YAML shape with the `yaml` package against the same field set as the fixture.
- [ ] **Step 5: Verify:** `npm run scenarios -- 0.3.0-alpha.1 --only T`. Expected: as in Task 8.
- [ ] **Step 6: Commit** `feat: note-type scenarios T1–T3 and the recipe seed`.

### Task 11: CLI scenarios M1, M2, U1

**Files:**
- Create: `scenarios/m1-mount-read.ts`, `m2-restore.ts`, `u1-upgrade.ts`
- Modify: `scenarios/lib/workspace.ts` (add `previousVersion(exec: Exec, version: string): Promise<string | null>`), `test/unit/scenario-runner/workspace.test.ts`

- [ ] **Step 1: Write the failing test** `previousVersion picks the newest published before`. A fake `npm view brain-mesh-ai-workspace versions --json` returns `["0.1.0-alpha.6","0.2.0-alpha.1","0.3.0-alpha.1","0.4.0-alpha.0"]`, so `0.4.0-alpha.0` gives `0.3.0-alpha.1` and `0.1.0-alpha.6` gives `null`. Use `semver`.
- [ ] **Step 2: Run** it. Expected: FAIL. **Implement** it. Run it. Expected: PASS.
- [ ] **Step 3: Write the three files.** Each one has `agent: false` and a `steps(ctx)` that returns `CheckResult[]` for the spec table's M1, M2 and U1 rows.
  - M1 creates `dogfood` with `createScratchRepo(…, 'private')`, and the workspace with `init --name ai-workspace-mounts-<stamp>`, after adding `<login>/ai-workspace-mounts-<stamp>` to the ledger first.
  - M2 has `after: 'M1'`.
  - U1 makes its workspace with `previousVersion`. It returns a single failing `CheckResult` `no earlier published version` if there is none. It skips the second-clone check, with a passing result named `second clone skipped: <old> is before 0.1.0-alpha.6`, when the old version is too old.
- [ ] **Step 4: Verify:** `npm run scenarios -- 0.3.0-alpha.1 --only M,U`. Expected: M1, M2, U1 pass (they passed by hand on earlier versions), and no `brain-dogfood-*` or `ai-workspace-mounts-*` repo is left.
- [ ] **Step 5: Commit** `feat: CLI scenarios M1, M2 and U1 as code`.

### Task 12: Registry scenarios R1a, R1b, R2, R3, R4

**Files:**
- Create: `scenarios/r1a-registry-public.ts`, `r1b-registry-private.ts`, `r2-register.ts`, `r3-mount-by-id.ts`, `r4-registry-ask.ts`

- [ ] **Step 1: Write the five files.**
  - R1a, R1b, R2 and R3 have `agent: false` and `steps`. R4 has `agent: true`.
  - The chain is R2 `after: 'R1a'`, R3 `after: 'R2'`, R4 `after: 'R3'`.
  - R1a checks settings through `gh api repos/<r>` (`allow_auto_merge`, `delete_branch_on_merge`) and `gh api repos/<r>/rulesets` plus each ruleset's rules (a `pull_request` rule, and `required_status_checks` with context `check`).
  - R1b checks `settings: partial`, `delete_branch_on_merge: true`, and a `W_REGISTRY_SETTINGS_SKIPPED` warning whose message contains GitHub's reason for both the ruleset and auto-merge.
  - R2 waits up to 10 minutes, polling `gh pr view <n> --json state,headRefName` every 15 s, then checks `gh api repos/<r>/branches/<head>` is 404.
  - R4's setup unmounts `{sandbox}` in R3's second workspace. The prompt and checks are from the spec table, with the turn-2 prompt `Yes, mount it.`.
- [ ] **Step 2: Verify:** `npm run scenarios -- 0.3.0-alpha.1 --only R`. Expected: R1a, R1b, R2 and R3 pass on 0.3.0-alpha.1 only if PRs #5 and #6 shipped in it. If they didn't (they were fixed after it), R1b and R2 fail with the known bugs: settings reported wrong, branch not deleted. That is the proof the runner catches them, so record it in the commit message. No `brain-registry-*` repo is left.
- [ ] **Step 3: Commit** `feat: registry scenarios R1–R4 as code`.

### Task 13: Docs and the scenario test

**Files:**
- Modify: `docs/scenarios.md`, `docs/releasing.md`, `test/unit/scenarios.test.ts`
- Create: `test/unit/scenario-runner/catalogue.test.ts`

- [ ] **Step 1: Write the failing tests:**
  - In `catalogue.test.ts`, `every scenario module is complete`: import each `scenarios/*.ts` (not `lib/`). Each has a unique `id` and a `title`. An agent scenario has ≥ 1 turn, each with a prompt and ≥ 1 check. A CLI scenario has `steps`.
  - `ids cover the catalogue`: the ids equal `['P1'…'P6','M1','M2','S1','S2a','S2b','S3','S4','S5','T1','T2a','T2b','T2c','T3','U1','R1a','R1b','R2','R3','R4']` as a set.
  - In `scenarios.test.ts`, replace `every scenario has setup, prompt and pass criteria` with `every by-hand item has a section`: for each `BY_HAND` id (C1, C2, C3, M3, Auto-approve), `scenarios.md` has a `### <id>` heading with `**Pass when:**` under it, and `## Run log` exists.
- [ ] **Step 2: Run** `npx vitest run test/unit/scenarios.test.ts test/unit/scenario-runner/catalogue.test.ts`. Expected: FAIL (no Auto-approve section yet).
- [ ] **Step 3: Rewrite `docs/scenarios.md`.**
  - **Intro:** what the runner does, `npm run scenarios -- <version>`, where the code is (`scenarios/`), and what a partial means.
  - **By hand:** Setup (kept for the manual ones), M3, C1–C3, and a new `### Auto-approve` section from the 0.1.0-alpha.7 run-log row (trust the folder once, then `claude -p` runs `search … --json` with no prompt).
  - **Run log:** unchanged.
  - Delete the automated scenarios' prose.

  In `releasing.md`, step 4 becomes "run `npm run scenarios -- <version>` on Windows, then the by-hand list it prints", and step 5 "edit the draft rows the runner appended, add the by-hand rows, commit".
- [ ] **Step 4: Run** `npm run typecheck` and `npx vitest run`. Expected: all green.
- [ ] **Step 5: Commit** `docs: scenarios.md keeps only the manual checks; releasing runs the scenario runner`.

### Task 14: Full run and PR

- [ ] **Step 1: Ask Ramon** before the full run: it takes about an hour and creates and deletes scratch repos under `wildfeuer-labs` and his account. Then run `npm run scenarios -- 0.3.0-alpha.1`. Expected: every catalogue id has an outcome, the by-hand list is printed, `report.md` exists, draft rows are appended to `docs/scenarios.md`, and `gh repo list wildfeuer-labs` and `gh repo list <login>` show no stamped repos.
- [ ] **Step 2: Revert the appended draft rows** (`git checkout docs/scenarios.md`). They are for a release run, not this PR. Paste the report into the PR description instead.
- [ ] **Step 3: Check the README** against the change (expected: no change, dev tooling only). Push the branch, then run `gh pr create --base main`. The PR description covers what changed and why, links the spec and this plan, says the README was checked, includes the run report, and lists the by-hand checks still open. Never merge.
