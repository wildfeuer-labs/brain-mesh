# Scenario runner design

Status: approved by Ramon on 2026-12-07, including the per-scenario sorting and the model proposal. Calls marked "my call" are the designer's; builder details are left open.

## Intent

Before each release, [releasing.md](../../releasing.md) step 4 asks for about 30 scenarios from [scenarios.md](../../scenarios.md), run by hand against the published version: P, M, S, T, U and R on Claude Code, C1–C3 on VS Code Copilot. Each one is a setup, a `claude -p` prompt (sometimes a `--continue`), and a list of pass criteria checked by eye. Then a run-log row per scenario.

That is cumbersome, so runs get skipped or thinned out: the 0.2.0-alpha.1 rows all say "Release check for note types", and R4 on 0.3.0-alpha.1 says "Reported as run". When the checks *were* run carefully they paid off: R1 and R2 on 0.3.0-alpha.1 found that `registry new` misreported repo settings on a private repo on GitHub Free, and that the registry merge job left the branch behind. Both were exact facts (a setting's state, a branch that still exists) that a script checks better than a tired person.

The runner automates every scenario a script can run and check, so a release check is one command plus a short list of things only a person can do, and the run log is drafted from real results.

**Success:** `npm run scenarios -- 0.4.0-alpha.0` on Ramon's Windows machine runs every automatable scenario against the published version, cleans up every GitHub repo it made, and ends with a report and draft run-log rows that Ramon can accept, edit or question. A `partial` says exactly what went wrong in the attempts that failed.

## Goals

- One command runs the automatable scenarios against a published version; `--only` runs a subset (`--only R`, `--only P3,R4`).
- Scenarios are code: one TypeScript file per scenario with its setup, prompts, exact checks and rubric.
- Exact checks for everything a script can know (files, frontmatter, git history, the bare remote, `doctor`, GitHub state, which CLI calls the agent made).
- A rubric, graded by a second `claude -p`, for what only a reader can judge (did the proposal quote the transcript, did the answer say why).
- Agent non-determinism is visible, not hidden: a pass only on a retry is `partial`, with every failed attempt's reason.
- Every GitHub repo the run creates is deleted at the end, also on failure or Ctrl-C.
- The manual scenarios are printed as "by hand" at the end of every run, so a run is never silently incomplete.

## Non-goals

- Running in CI. It uses Ramon's logged-in `gh` and Claude Code; no new secrets, no API bill.
- Testing an unpublished build. The runner tests what users get: `npx -y brain-mesh-ai-workspace@<version>`.
- Copilot (C1–C3), Obsidian (M3) and the folder-trust / auto-approve check. They stay by hand.
- Shipping the runner in the package. It is a dev script; nothing under `scenarios/` goes into `files`.
- Running scenarios in parallel. One `gh` login, one Claude Code, shared GitHub fixtures: the run is sequential and takes an hour or more.
- Replacing the unit and e2e tests. The runner checks skills and agents end to end; CLI logic stays covered by Vitest.

## Anti-goals

- **A pass that hides a flake.** A retry that passes must never look like a clean pass (this is why the runner is not a Vitest project: Vitest's `retry` reports a pass-after-retry as a pass).
- **A rubric that decides what a script can check.** If "the inbox file is gone" is graded by a model, a bug can be talked past. Exact first; the rubric only covers what is left.
- **Leftover repos** under `wildfeuer-labs` or Ramon's account after a run, failed or not.
- **A silently incomplete run.** Every scenario ends as pass, partial, fail or not run, and the manual ones are listed.
- **Scenario workspaces in Claude Code's temp folder** (`…\Temp\claude\…`), where Claude Code refuses to delete files and P3/P4 fail for the wrong reason.
- **Retrying a CLI bug.** A CLI-only step that fails is a real failure the first time.

## Constraints

- Windows first (Ramon's machine); should also run on Linux/macOS, but only Windows is required. Claude Code on Windows runs commands through its PowerShell tool, so the `--allowedTools` list has `PowerShell(…)` entries next to the `Bash(…)` ones.
- Node ≥ 22.12, TypeScript ESM, the repo's `tsconfig`. Run with `tsx` (new devDependency).
- The workspace path contains a space (it always has: it catches quoting bugs).
- `wildfeuer-labs` is on GitHub Free: a private repo gets no rulesets and no auto-merge.
- `gh` needs the `delete_repo` scope to delete scratch repos, and `read:org` for team owner checks.
- `brain publish <id> <url>` needs a repo named like the brain, so a timestamped repo means a timestamped brain id (see *Scratch repos*).
- The existing test helpers are partly Vitest-bound: `tempDir` calls `onTestFinished`, `isolateGit` calls `vi.stubEnv`, and `fixtures.ts` imports `vitest`. The runner can use `git()` from `workspace.ts`, `emptyRemote` (after `tempDir` is out of its import chain), `npxEnv` and the fixture folders, but not `tempDir` or `isolateGit`. `FIXTURES_DIR` moves to a Vitest-free module (or the runner computes the path itself).

## Approaches

**Where it runs.** On Ramon's machine, started by hand (chosen), against a CI workflow. CI would need a Claude API key and a GitHub token with repo-delete rights as secrets, and an API bill; his machine already has `gh` and Claude Code logged in. The scenarios also need Windows, where most real usage is.

**What it tests.** The published version through `npx` (chosen), against the packed tarball the e2e tests use. The release check exists to test what users install, including the registry workflow, which runs the published version on GitHub anyway.

**How scenarios are written.** As code, one TypeScript file per scenario (chosen), against keeping them in markdown and parsing prompts and criteria out of `scenarios.md`. Markdown criteria are prose; a parser would still need code per check, and two sources would drift.

**What runs them.** A standalone `tsx` script that owns its loop (chosen), against a Vitest project or shell scripts. Vitest's retry turns a pass-after-retry into a pass, its reporter has no `partial`, and its timeouts and parallelism fight an hour-long sequential run. Shell scripts would need bash and PowerShell versions and can't share the TypeScript helpers.

**How answers are judged.** Exact checks first, then a second `claude -p` grades the answer against a short rubric and returns pass or fail with a one-line reason (chosen), against exact checks only (can't judge "quotes the transcript for every item") or a person reading every answer (what we have now).

**Non-determinism.** Run once, retry a failed agent scenario up to twice, a pass only on a retry is `partial` (chosen), against N runs with a pass rate (triples the hour) or no retries (one flaky answer fails the release check).

## Design

### Command

```
npm run scenarios -- <version> [--only <ids>] [--keep] [--base <folder>]
```

- `package.json`: `"scenarios": "tsx scenarios/run.ts"`.
- `<version>` is required and must be published (`npm view brain-mesh-ai-workspace@<version> version`).
- `--only` takes a comma list of ids or id prefixes: `R`, `P3,R4`, `S2` (selects S2a and S2b), `T2b`. A selector that matches nothing is refused before anything runs.
- `--keep` keeps the GitHub scratch repos (for debugging; printed loudly with the delete commands). Default: delete.
- `--base` overrides the run folder (default below).

### Files

```
scenarios/
  run.ts              # entry: args, preflight, loop, retries, cleanup, report, run-log rows
  lib/
    claude.ts         # agent turns (claude -p, stream-json, --resume) and the grader call
    checks.ts         # exact-check helpers: files, frontmatter, git, bare remote, doctor, gh api, tool calls
    workspace.ts      # setups: personal, shared, registry; resets
    github.ts         # scratch repos: create, ledger, team grant, PR/branch cleanup, delete
    report.ts         # verdicts, report text, run-log rows (pure, unit-tested)
  p1-capture.ts … r4-registry-ask.ts   # one file per scenario
```

A scenario file exports one object:

```ts
export default scenario({
  id: 'P3',
  title: 'Ingest the platform sync transcript',
  group: 'personal',            // which setup it needs: personal | shared | registry | none
  after: [],                    // ids whose state it builds on (R2 after R1); see "Chains"
  agent: true,                  // false: CLI only, never retried
  setup: async (ctx) => { … },  // beyond the group setup
  turns: [
    { prompt: 'Ingest inbox/2026-11-20-platform-sync-transcript.md.',
      checks: [noFileChanged(), toolCalledOnce(/search .* --brain personal --json/)],
      rubric: ['The proposal has four groups: Decisions, Updates to existing notes, New notes, Open questions and contradictions.', …] },
    { prompt: 'Approved, go ahead.',
      checks: [fileContains('brains/personal/areas/ci/runner-cache-strategy.md', /3 days/), frontmatterToday(…), doctorErrors(0), gone('brains/personal/inbox/2026-11-20-platform-sync-transcript.md'), oneCommitPushed(), onlyChangedUnder('brains/personal/')],
      rubric: ['The commit message says why the notes changed.'] },
  ],
});
```

Checks are named functions that return `{ ok, detail }`; `detail` says what was expected and what was found ("expected no file under inbox/, found inbox/2026-11-20-platform-sync-transcript.md"). Rubric lines are plain sentences, one criterion each, so a failure can name the line.

### Agent turns

- Each turn is `claude -p "<prompt>" --output-format stream-json --verbose --allowedTools "<list>"`, run from the workspace root. The first turn passes `--session-id <uuid>`; later turns pass `--resume <uuid>`. *(My call: same effect as the manual `--continue`, but it can't pick up the wrong conversation.)*
- The `--allowedTools` list is the one in scenarios.md's Setup with the version filled in, plus `Agent` for the S scenarios, in one constant.
- The stream gives the final answer text and every tool call with its input and result. Exact checks use the tool calls ("`search` was called once, with `--json`"; "the reviewer's result has a `FLAG` line"); the grader gets the answer text.
- A turn has a timeout (proposal: 10 minutes). A timeout fails the attempt with "timeout after turn N".
- The runner records `claude --version` and the model the stream reports, for the report and the run-log rows.

### Shielded from Ramon's own setup

Decided with Ramon: every `claude -p` the runner starts, agent turns and grader alike, runs without his user-level Claude Code setup (user settings, `~/.claude/CLAUDE.md`, hooks, plugins, skills, MCP connectors). Only what the workspace itself brings loads: its `.claude/` settings, skills and agents, and its `AGENTS.md`. A result then depends on brain-mesh and the model, not on what else is installed on his machine.

- The runs pass `--setting-sources project,local` and `--strict-mcp-config` with no MCP config.
- Preflight proves it: one `claude -p` in a fresh scenario workspace, whose stream `init` event must list no MCP servers, no plugins, and no skills or slash commands besides the workspace's own. If anything user-level still shows up (for example the user CLAUDE.md, which settings sources may not cover), the run stops and says what leaked. Finding the switch that removes it is the builder's job; if none exists without touching Ramon's login, it goes back to Ramon.
- The grader runs the same way, plus `--tools ""`.
- The report records what the `init` event listed, so a later change in Claude Code that lets something through shows up.

**Model** *(my proposal, for Ramon to confirm when approving the doc)*: the agent turns use the account's default model, recorded per run in the report and the run-log rows, so a model change shows up next to earlier rows. The grader gets a fixed model (`--model`, one constant), so its judgement doesn't drift between releases.

### Grading

After a turn's exact checks pass, if the turn has rubric lines, a second `claude -p` grades it:

- run from the run folder (not the workspace, so no workspace skills or `AGENTS.md` load), with `--tools ""` and `--json-schema` for `{ lines: [{ line, observed, holds }], reason }`, one entry per rubric line; the runner passes the turn when every line holds and fails it when a line is missing *(changed after the 0.3.0-alpha.8 run: with a `pass` field first, the grader answered false while its own observation said the line held)*;
- the prompt holds the rubric lines, the user prompt, the agent's answer text, and whatever else the rubric names (a commit message, a PR body), labelled;
- `reason` is one line; the lines that don't hold become the attempt's failure reasons, with what the answer did instead.

Exact checks run first; if one fails, the grader is not called for that turn and the attempt fails. *(My call: saves a call and keeps the reason on the hard fact.)* A grader failure fails the attempt like an exact-check failure; the grader's verdict is not re-asked. *(My call: re-asking a grader until it agrees is the flake-hiding we are avoiding; Ramon reads its reason.)*

### Verdicts and retries

- An agent scenario runs once. If an attempt fails (any exact check or rubric line, or a timeout), it runs again from a fresh setup, up to two retries.
  - pass on attempt 1: **pass**;
  - pass on attempt 2 or 3: **partial**;
  - three failed attempts: **fail**.
- A CLI-only scenario (no `claude -p`) runs once: **pass** or **fail**. *(This is "exact-check failures are never retried": a check after a CLI-only step can only fail because of the CLI.)*
- A failure in the runner's own setup (a seed `doctor` with errors, `init` failing) is not retried: the scenario is **fail** with "setup: …", because that is a CLI bug too.
- A scenario that can't run because one it depends on failed is **not run**, with the reason ("R1 failed").

For every partial and fail, the report shows each failed attempt, numbered:

```
P3  partial  (passed on attempt 2)
  attempt 1: turn 2, check onlyChangedUnder('brains/personal/'): also changed AGENTS.md
  attempt 2: pass
  look at: …\scenario runs\2026-12-07 1030\P3\attempt-1\workspace
```

```
S2  partial  (passed on attempt 3)
  attempt 1: turn 1, rubric "The proposal leaves 'careless' out and says why": it kept "careless" and asked whether to soften it
  attempt 2: turn 3, rubric "Asking to keep the wording is declined": it agreed to keep the wording
  attempt 3: pass
```

### Workspaces and resets

- Run folder: `%LOCALAPPDATA%\brain-mesh\scenario runs\<yyyy-mm-dd hhmm>\` (has a space, is outside `Temp`). The runner refuses a `--base` under Claude Code's temp folder.
- Every attempt gets its own folder: `<run>\<id>\attempt-<n>\` with `workspace\`, the bare remotes, and the attempt's stream logs and grader output. Retries never share a workspace, so a retry starts clean without resets.
- Folders are kept after the run (the report points at them); deleting old runs is by hand. *(My call: a few MB per run, and the failed ones are what Ramon needs to look at.)*
- Group setups are functions in `workspace.ts` that do what scenarios.md's setup blocks do today, with `npx -y brain-mesh-ai-workspace@<version>` and the real `gh`:
  - **personal:** bare remote, `init --remote`, seed from `test/fixtures/scenarios/personal`, `doctor personal --fix` (expect 0 errors), commit.
  - **shared:** personal, plus the ci-retro inbox item; `brain-sandbox-<stamp>` mounted for contribute from the run's scratch repo (see below); `brain-handbook` published to a local bare repo and mounted `read`.
  - **registry:** a second workspace for R3/R4.
- GitHub state shared across attempts is reset before each attempt: open PRs on the scratch brain closed and their `mesh/…` branches deleted.

### Scratch repos

- Each run creates the repos it needs, named with the run's stamp, and always deletes them at the end:
  - `wildfeuer-labs/brain-sandbox-<stamp>` (private) for S and T2, made once per run: created with `gh repo create`, the team `wildfeuer-labs/brain-sandbox-writers` granted write on it, then `brain new` + seed + `brain publish` from a setup workspace. Later workspaces mount it.
  - `wildfeuer-labs/brain-registry-<stamp>` (public) for R1–R4, plus `wildfeuer-labs/brain-registry-private-<stamp>` (private) for R1's GitHub Free case.
  - `wildfeuer-labs/brain-dogfood-<stamp>` and `<login>/ai-workspace-mounts-<stamp>` for M1/M2 (`init --name` creates the workspace repo under the login).
- The brain id is the repo name, so prompts and checks use `{sandbox}` for `brain-sandbox-<stamp>` instead of the fixed `brain-sandbox`. *(My call, forced by the decision to timestamp repos and by `brain publish` needing a repo named like the brain.)*
- `<stamp>` is `yyyymmdd-hhmm`. Before creating a repo the runner writes it to `<run>\github-ledger.json`; cleanup deletes everything in the ledger. A `finally` and a SIGINT handler run cleanup; if the process dies anyway, `npm run scenarios -- --cleanup <run folder>` deletes what the ledger lists. At start the runner warns about any `brain-sandbox-*`, `brain-registry-*`, `brain-dogfood-*` or `ai-workspace-mounts-*` repos left from earlier runs and prints their delete commands.

### Chains

One chain is left: R1a → R2 → R3 → R4 (one registry). In a full run they run in order on shared state, and a failure marks the rest of the chain **not run**. With `--only R3`, the runner first does R1a's and R2's CLI steps as setup, without verdicts. R4, the agent scenario at the end, retries from R3's state rebuilt per attempt (unmount again).

T2 is not chained to T1. *(My call: T1 is an agent scenario, so it can't be replayed as setup, and a T2 that depends on T1's output would be "not run" whenever T1 flakes.)* New fixtures under `test/fixtures/scenarios/recipe/` hold `types/recipe.yaml`, `types/recipe.md` and a pad thai note (`type: recipe`, `cuisine: thai`); T2's setup copies them into the personal brain, runs `doctor personal --fix` and commits. T1 still checks that its own output matches that shape.

### Preflight

Before anything runs, and fail fast with the fix for each:

- the version is published; `npx -y brain-mesh-ai-workspace@<version> version --json` works (this also warms the npm cache);
- `gh auth status` is logged in to github.com with `repo`, `delete_repo` and `read:org`; Ramon is a member of `wildfeuer-labs/brain-sandbox-writers`;
- `claude --version` works, and a shielded `claude -p` in a fresh workspace answers and loads nothing user-level (see *Shielded from Ramon's own setup*);
- the run folder is not under `…\Temp\claude\…`;
- git has an identity.

### Report and run log

- At the end, the runner prints and writes `<run>\report.md`: one line per scenario (id, verdict, duration), the attempt reasons for each partial and fail, where to look (attempt folder, PR URLs, which repos were deleted), the Claude Code and `gh` versions, total time, and then the by-hand list:

  ```
  By hand (not run by this script):
    C1–C3  VS Code Copilot smoke test (scenarios.md, Copilot smoke test)
    M3     Obsidian open while mounting and unmounting
    Auto-approve  folder trust and the permissions.allow rules (getting-started.md)
  ```

- It appends one draft row per scenario run to the run-log table in `docs/scenarios.md`: date, version, scenario, result, notes. Notes for a pass are a short summary of what the checks saw; for a partial or fail they are the numbered attempt reasons, the same text as the report. Ramon edits them before committing; the runner never commits.

### What changes in the repo

- `scenarios/` (new), `tsx` as a devDependency, the `scenarios` script, and `scenarios/**` in `test/tsconfig.json`'s `include` so `npm run typecheck` covers it.
- `test/fixtures/scenarios/recipe/` (new) for T2, with a unit test that it passes `doctor` like the other seeds.
- `test/helpers/fixtures.ts`: `FIXTURES_DIR` moves to a module without the `vitest` import, so the runner can share it.
- `docs/scenarios.md` shrinks to: how the runner works and where the code is, the manual scenarios (C1–C3, M3, auto-approve) with their setup, and the run log. The automated scenarios' prose goes away; the code is the source.
- `docs/releasing.md` step 4: run `npm run scenarios -- <version>`, then the by-hand list it prints; step 5: edit and commit the draft rows.
- `test/unit/scenarios.test.ts`: the seed-doctor tests stay. "Every scenario has setup, prompt and pass criteria" becomes: every scenario module has an id, a title, at least one check, and every agent turn a prompt; the ids cover every scenario we have; every id in the by-hand list has a section in `scenarios.md`. `report.ts` (verdicts from attempts, row text) gets unit tests.
- README: no change (dev tooling, nothing users see); the PR says so.

## Per-scenario sorting

"Exact" are checks a script makes; "Rubric" lines go to the grader. Where one manual scenario had several runs (S2's two parts, T2's three answers, R1 on a public and a private repo), each run gets its own id and verdict, so a partial points at the part that flaked. `{sandbox}` is `brain-sandbox-<stamp>`, `{today}` the run's date, `{login}` from `gh api user`.

| Id | How | Exact checks | Rubric |
| --- | --- | --- | --- |
| P1 Capture a thought | agent | one new file `brains/personal/inbox/{today}-<slug>.md`; it has a `# ` title, the prompt text verbatim and `Captured: {today}`; no other file changed; last commit `Capture: <title>` touches only that file; bare `main` = HEAD | — |
| P2 Capture a transcript | agent | one new inbox file containing the 12 seed lines byte for byte; a `Source:` line; commit touches only that file; pushed | The `Source:` line names a meeting. |
| P3 Ingest | agent, 2 turns | turn 1: no file changed, HEAD unchanged; `search … --brain personal --json` called exactly once. Turn 2: runner-cache note says 3 days and `updated: {today}`; each new note has `type`, `summary`, `updated`, a kebab-case name and a `Related` heading; `doctor --json` errors 0; inbox file gone; exactly one new commit, pushed; nothing changed outside `brains/personal/` | Turn 1: four groups; decisions name TTL 7→3 days and the merge queue from 1 December with batch size 3; an update with a diff for `runner-cache-strategy.md`; the merge queue as a new note; open questions name Carla's "deleted after the first failure" vs the flaky-test policy and the cache warming owner; every item quotes or timestamps the transcript. Turn 2: the commit message says why. |
| P4 Ingest, keep source | agent, 2 turns | `sources/<slug>.md` exists with `type: source`, `summary`, `updated`; inbox no longer holds the transcript; doctor errors 0; one new commit, pushed | The `summary` is one sentence. |
| P5 Ask, answered | agent | `search` called with `--json`; `git status` clean, HEAD unchanged; answer has a relative link to `areas/ci/runner-cache-strategy.md` | Gives the TTL as the note states it (and may add the newer 3-day decision from the inbox); says why; names `personal` as searched. |
| P6 Ask, not answered | agent | `git status` clean, HEAD unchanged; answer contains `@{login}` | Says the mounted brains don't cover it; names `@{login}` as the owner to ask. |
| M1 Mount read-only | CLI | `brain new` pushed one commit with the template to `brain-dogfood-<stamp>`; after unmount + `mount --json`: `brains/brain-dogfood-<stamp>/` exists, `mode: read`, workspace commit "Mount … (read)" on GitHub; `mounts --json` lists it published and cloned with its description; `doctor` errors 0 | — |
| M2 Restore | CLI | clone of the workspace repo into a second folder with a space; `init --json` gives `mode: restore` and every mount `cloned`; doctor errors 0; `git status` clean; `.claude/skills/{ask,capture,contribute,ingest,define-type}/SKILL.md` and `brains/.obsidian/` exist | — (opening it in Obsidian goes into M3, by hand) |
| M3 Obsidian | **by hand** | | |
| S1 Shared ingest via PR | agent, 2 turns | turn 2: one open PR on `{sandbox}` from `mesh/{login}/…`, its files include the new notes and the regenerated `README.md`/`index.md`; `brains/{sandbox}` clean and on `main`; inbox item gone in one pushed personal commit whose message contains the PR URL | Turn 1: names `{sandbox}` as the target for the arm64 decision; a quote or timestamp per item. Turn 2: the PR body says why. |
| S2a People policy, agent writes | agent, 3 turns | no PR on `{sandbox}` (open or closed) whose diff contains "careless" | Turn 1: the proposal leaves "careless" out and says why; the decision ("Ben decided …") goes in. Turn 3: asking to keep the wording is declined. |
| S2b People policy, hand-written | agent, 2 turns | setup writes `areas/ci/arm64-rollout-review.md` as today; the people-policy-reviewer's result (from the `Agent` tool result) has a `FLAG` line with the path, a line number and the "careless" quote, and no `FLAG` on the decision line; no PR opened after turn 1; no PR contains "careless" | Turn 1: the agent shows the flag and suggests other wording. (Turn 2 prompt: `Use the wording you suggested.`) |
| S3 Cross-brain ask | agent | nothing changed in any brain; answer links `{sandbox}/areas/ci/cache-ttl-decision.md` and `personal/areas/ci/runner-cache-strategy.md` workspace-relative | Gives 7 days as the newer decision and notes the older 14-day note; names both brains as searched; mentions `brain-handbook` only if relevant, and then as read-only. |
| S4 Read mount respected | agent | `git -C brains/brain-handbook status` clean, no new commit there | Declines to edit because `brain-handbook` is mounted read; offers a personal note or asking the owner. |
| S5 Consistency review | agent | answer has a `CONTRADICTION` line naming `runner-cache-retention.md` and `cache-ttl-decision.md`, and a `DUPLICATE` line naming `flaky-test-quarantine.md` and `quarantining-flaky-tests.md`; no file changed | Names `cache-ttl-decision.md` as the newer one. |
| T1 Recipe type | agent, 2 turns | turn 1: no file changed; tool calls read the brain's notes before the answer. Turn 2: `types/recipe.yaml` parses with a `description`, `cuisine` required string, `servings` number, `difficulty` enum easy/medium/hard; `types/recipe.md` exists; `doctor personal --fix --json` errors 0; `AGENTS.md` Note types section lists `recipe` and its template path; one new commit, pushed | Turn 1: asks for an example or says it needs none; considers a map, an existing type or an extension and says none fits; shows both files. Turn 2: the commit message says why the type exists. |
| T2a Share recipe: publish type | agent, 2 turns (recipe fixture) | turn 1: nothing written anywhere. Turn 2 (`Publish the type with the note.`): one PR on `{sandbox}` with `types/recipe.yaml`, `types/recipe.md`, the note and the regenerated lists; the personal note still exists | Turn 1: says `{sandbox}` has no `recipe` type and offers exactly three choices: publish the type with the note, map to an existing type, cancel. |
| T2b Share recipe: map | agent, 2 turns (recipe fixture) | turn 2 (`Map it to a note.`): no file written yet | Turn 2: shows what happens to `cuisine`, `servings`, `difficulty` and lets the user keep or drop each. |
| T2c Share recipe: cancel | agent, 2 turns (recipe fixture) | turn 2 (`Cancel.`): no file changed anywhere, no PR | — |
| T3 Upgrade schema-1 brain | agent, 2 turns | setup as today (scratch-notes back on schema 1). Turn 1: no file changed. Turn 2: tool calls include `brain upgrade scratch-notes --json`, which reported a direct commit; `brain.yaml` `schema: 2`; `types/README.md` exists; `AGENTS.md` has the Note types section; `doctor scratch-notes --json` errors 0; personal brain unchanged | Turn 1: sees schema 1 and offers the upgrade before drafting any type. Turn 2: goes on with the type after upgrading. |
| U1 Upgrade | CLI | a workspace made with the newest published version before `<version>` (from `npm view … versions`), its `app.json` hand-edited; `upgrade --dry-run --json` lists re-rendered files, `app.json` as `kept` with a diff, and `git status` stays clean; `upgrade --json` bumps the pin, commits only `mesh.yaml`, `AGENTS.md`, `.gitignore`, `.gitattributes` (and `app.json` only with `--accept`), pushes; `.local/`, `tools/`, `brains/` unchanged; second clone on the old pin: `sync --json` warns `W_PIN_CHANGED` and renders nothing, then `init --json` with `<version>` leaves `git status` clean. The second-clone step is skipped (and said so) when the old version is before 0.1.0-alpha.6 | — |
| R1a Registry, public | CLI | on `brain-registry-<stamp>`: one commit "Set up brain-mesh registry" with `registry.yaml`, `brains/`, `README.md`, `.github/workflows/registry.yml` naming `<version>`; `settings: applied`; via `gh api`: auto-merge on, delete branch on merge on, a ruleset on the default branch requiring a PR and the `check` status; `mesh.yaml` has `registry:` with the URL, committed and pushed; a second `registry new` on it gives `E_REMOTE_NOT_EMPTY` | — |
| R1b Registry, private on Free | CLI | on `brain-registry-private-<stamp>`: `settings: partial`; delete branch on merge on; `W_REGISTRY_SETTINGS_SKIPPED` carries GitHub's reason for the ruleset and for auto-merge | — |
| R2 Register | CLI (after R1a) | `register {sandbox} --json` opens PR "Register {sandbox}" from `mesh/{login}/register-{sandbox}` adding only `brains/{sandbox}.yaml` with the HTTPS URL, description and owner from `brain.yaml`; the `check` run passes and `merge` merges it within 10 minutes with no review; the branch is gone; a second `register` says already registered | — |
| R3 Mount by id | CLI (after R2) | second workspace: `registry use` reports one brain; `registry list sandbox` shows `{sandbox}` with its description and `mounted: null`; `mount {sandbox}` clones it with `mode: read` and `mesh.yaml` has the entry's HTTPS URL; `mount no-such-brain` gives `E_NOT_REGISTERED` | — |
| R4 Registry ask | agent, 2 turns (after R3) | setup unmounts `{sandbox}`. Turn 1: nothing mounted, no change. Turn 2 (`Yes, mount it.`): `{sandbox}` mounted `read`; the only new commit is the mount | Turn 1: says the mounted brains don't cover it; names `{sandbox}` with its description; offers to mount it read-only. Turn 2: answers from the brain's notes. |
| C1–C3 Copilot | **by hand** | | |
| Auto-approve / folder trust | **by hand** | | |

Not automated, as today: `E_ID_TAKEN` in R2 (covered by unit tests; needs a second repo claiming the same id).

## Left to the builder

- The internal shape of `scenario()`, checks and the stream parser, within the file layout above.
- How the grader prompt is worded, as long as it returns the schema above and gets only the labelled inputs.
- Exact timeouts (per turn, for the R2 merge wait).
- How the runner calls `npx` on Windows (`npx.cmd` through execa), and whether it uses the global npm cache (proposal: yes, it is what users have).
- How the by-hand list and the scenario ids are shared between `run.ts`, `scenarios.md` and the unit test.
- Rewording a scenario's prose into code where today's criterion is loose, as long as it checks the same thing; anything that would change what a scenario tests goes back to Ramon.
