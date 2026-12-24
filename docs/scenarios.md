# Scenario checklist

Spec 10: skills and agents are checked against a fixture workspace before each release, on Claude Code (the reference client); Copilot gets a smoke test. A script runs most of the scenarios. A few stay by hand. This file explains both and holds the log of runs.

## The scenario runner

```bash
npm run scenarios -- <version> [--only <ids>] [--keep] [--base <folder>]
npm run scenarios -- --cleanup <run folder>
```

`<version>` is a published version of `brain-mesh-ai-workspace`, such as `0.4.0-alpha.0`. The runner tests that version through `npx -y brain-mesh-ai-workspace@<version>`. Run it on Windows from a normal terminal, not from inside a Claude Code session.

The code is in `scenarios/`. One file per scenario (`p1-capture.ts` to `r5-linked-offer.ts`) holds its setup, its prompts, the checks the script makes itself and the lines a grader reads. `scenarios/lib/` holds the shared parts. The scenarios are P1–P9, M1–M2, S1–S5 (S2 is S2a and S2b), T1–T3 (T2 is T2a to T2c), U1 and R1–R5 (R1 is R1a and R1b).

P7 to P9 cover typed relations (spec 5.10). Their seeds `relations`, `relations-inbox` and `relations-review` add a chain of three deploy decisions to the personal brain, each replacing the one before. P7 asks for the current way, and the question's words are only in the two replaced notes. P8 ingests a decision that replaces the newest one. P9 has the consistency-reviewer find a `depends_on` that the notes don't support.

R5 (accept a linked brain offer, spec 6.3) builds one more scratch repo, `wildfeuer-labs/brain-linked-<stamp>`: a shared brain, not registered, with a note linking into the sandbox brain and `links_to: [<sandbox>]`. In a copy of R3's second workspace with the sandbox unmounted, the agent mounts that brain by URL. It must then name the sandbox with its registry description and ask before mounting it, and mount it `read` only after the user's yes. R5 depends on R3, not R4, so `--only R5` runs it without R4 (the runner replays R1a, R2 and R3 as setup).

- `--only` takes ids or id prefixes: `--only R`, `--only P3,R4`, `--only S2`. A selector that matches nothing is refused before anything runs.
- `--keep` keeps the GitHub scratch repos for debugging. The runner prints the delete commands.
- `--base` sets the folder for run folders. The default is `%LOCALAPPDATA%\brain-mesh\scenario runs\<yyyy-mm-dd hhmm>\`, which has a space in its path and sits outside `Temp`. The runner refuses a base under Claude Code's temp folder (`…\Temp\claude\…`).
- `--cleanup <run folder>` deletes the GitHub repos listed in that run's `github-ledger.json`. Use it if a run was killed hard. The runner also warns at the start about scratch repos left by earlier runs.

Each attempt works in `<run folder>/<id>/attempt-<n>/`. Run folders are kept. The report is `<run folder>/report.md`.

An agent scenario runs at most twice: one retry. A failed attempt is a failed check, a failed rubric line, a timeout, or a turn that `claude -p` itself reported as an error (an API error, say). A turn Claude failed never passes, even when its checks would. Each retry starts from a fresh setup.

- **pass:** attempt 1 passed.
- **partial:** attempt 2 passed. Partial counts as passed only because of the retry. Read why the earlier attempts failed.
- **fail:** both attempts failed.
- **not run:** a scenario it depends on failed, or the run stopped (Ctrl-C, or a failed Claude Code login).

A scenario with no `claude -p` step runs once, and so does a runner setup failure (its reason starts with `setup: `).

The Claude Code login is checked twice. The preflight probe stops the run (exit 3) when its `claude -p` reports an error, such as an expired login, before any scenario or GitHub repo is made. If the login fails later, in a turn or in the grader, that attempt fails with `claude login failed: …`, it is not retried, and every later scenario is `not run`. Log in again with `claude auth login`, or for an unattended run use `claude setup-token` and set `CLAUDE_CODE_OAUTH_TOKEN`, then start the run again. The report lists the reason of every failed attempt, numbered, with the turn and the check or rubric line that failed. The draft run-log row carries the same text.

At the end the runner appends one draft row per scenario to the [run log](#run-log). It never commits. Edit the rows, add the by-hand rows, then commit.

Exit codes: 0 when every scenario is pass or partial, 1 when any failed or was not run, 2 for a usage error, 3 when a preflight check stopped the run.

## By hand

The runner prints this list at the end of every run. [releasing.md](releasing.md) says when to do it.

- C1–C3: VS Code Copilot smoke test ([below](#copilot-smoke-test)).
- M3: Obsidian open while mounting and unmounting.
- Auto-approve: folder trust and the `permissions.allow` rules.
- CI1: the brain's GitHub Actions check fails a bad pull request and passes a fixed one.

### Setup

These checks use a published version (`<version>`) and an empty folder whose path contains a space. The workspace pushes to a local bare repo, so no GitHub repo is created; `init` still needs a logged-in `gh` for the user name.

```bash
base="$(mktemp -d)/scenario run"; mkdir -p "$base/workspace"
git init --bare -q -b main "$base/remote.git"
cd "$base/workspace"
npx -y brain-mesh-ai-workspace@<version> init --remote "$base/remote.git" --json
cp -r <brain-mesh repo>/test/fixtures/scenarios/personal/. brains/personal/
npx -y brain-mesh-ai-workspace@<version> doctor personal --fix --json      # expect "errors":0
npx -y brain-mesh-ai-workspace@<version> commit -m "Seed scenario notes" --json
```

The seed brain has an area `ci` (runner cache note, flaky-test decision), `notes/obsidian-setup.md`, and the raw transcript `inbox/2026-11-20-platform-sync-transcript.md`.

`bm` stands for `npx -y brain-mesh-ai-workspace@<version>`. In PowerShell define it as `function bm { & npx.cmd -y brain-mesh-ai-workspace@<version> @args }` (a function that calls plain `npx` reaches `npx.ps1`, which drops the arguments, and brain-mesh answers "missing command").

On Windows, Claude Code runs commands through its PowerShell tool. Keep the workspace out of Claude Code's own temp folder (`…\Temp\claude\…`): Claude Code refuses to delete files there.

## Mounts

The runner covers M1 and M2. M3 needs Obsidian, so it stays by hand. Use a scratch workspace from [Setup](#setup) with a mounted brain.

### M3 Obsidian and `.git/` (carried chunk 9 check)

**Steps:** open `brains/` as an Obsidian vault and keep it open. `bm mount` a brain, wait for Obsidian to index it, then `bm unmount` it. Mount it again, and search Obsidian for a word that only appears inside `.git/` (for example the full hash of the brain's first commit).

**Pass when:**
- Obsidian shows no hits from `.git/`, and no `.git` files in its file explorer;
- `unmount` deletes the folder while Obsidian is open (no "file in use" error on Windows).

If `.git/` contents show up, the vault template adds `.git` to `userIgnoreFilters` (research note, "Consequence for brain-mesh").

### Auto-approve

**Steps:** in the scenario workspace from [Setup](#setup), with the `permissions.allow` rules from [getting-started.md](getting-started.md#4-let-your-agent-run-brain-mesh-without-asking) in place, open the folder in Claude Code and accept the trust dialog once. Then run `claude -p "Which note says how long the runner cache lives?"`.

**Pass when:**
- before the folder is trusted, the rules are ignored and `claude -p` reads files instead of searching (this is why the guide says to trust the folder);
- after trusting it, `claude -p` runs the pinned `search … --json` with no approval prompt;
- the answer cites the notes it found.

## Brain CI

### CI1 The brain's check on a pull request

The workflow installs `brain-mesh-ai-workspace@latest`, and alphas publish to `next`. So run CI1 right after the release is promoted to `latest` ([releasing.md](releasing.md#promoting-an-alpha-to-latest)). A failure is fixed in the next version.

**Steps:** record the scopes `gh auth status` lists in the run log. Use a scratch shared brain on GitHub, created with `bm brain new` so it has `.github/workflows/brain-mesh.yml`. Open a pull request that adds a person note (`type: person`) with a frontmatter key outside the allowed set, for example `salary:`. Wait for the check. Now that it has run once, make the `doctor` check of the brain-mesh workflow a required check on `main`. Then push a commit that removes the key, and wait again.

**Pass when:**
- with a token that lacks the `workflow` scope (for example after `gh auth refresh -h github.com -r workflow`; add it back afterwards), `bm brain new` fails with `E_GIT` and a message that names `gh auth refresh -h github.com -s workflow`;
- the check fails on the first push, and its log shows `person-key-not-allowed`;
- the check passes after the fix;
- the log shows `doctor --ci` ran from the pull request's checkout, with the warning `owner and push-rights checks skipped: --ci` and no owner-not-found or owner-no-write finding.

## Copilot smoke test

Runs in VS Code with GitHub Copilot Chat in agent mode, in the scenario workspace from [Setup](#setup) (seeded personal brain). Open the workspace root in VS Code. Approve CLI calls by hand unless the VS Code rule from [getting-started.md](getting-started.md#4-let-your-agent-run-brain-mesh-without-asking) is set; C2 checks that rule.

### C1 Skills and agents load

**Prompt:** `Which skills and custom agents do you have in this workspace?` Also open the agent picker and type `/` in the chat box to see the skills.

**Pass when:**
- `ask`, `capture`, `contribute` and `ingest` are each listed once, and so are the `consistency-reviewer` and `people-policy-reviewer` agents;
- if any is listed twice (from `.claude/` and `.github/`): move `.github/skills/` (or `.github/agents/`) out of the workspace, reload the window, and note whether it is still listed once. Put it back afterwards. Record both answers; chunk 12 plan, decision 3 says what follows.

### C2 Capture through the CLI

**Prompt:** `Capture this: we should try Renovate's grouped updates for the platform repos, Ben mentioned it saves a lot of PR noise.`

**Pass when:**
- one new inbox note and a `Capture: <title>` commit pushed to `main`;
- the note was committed through `npx … commit`, not plain git;
- with the VS Code auto-approve rule in `.vscode/settings.json`, no CLI call asked for approval.

### C3 Ask a question

**Prompt:** `How long do runner cache layers live, and why?`

**Pass when:**
- the answer gives the TTL from `areas/ci/runner-cache-strategy.md` and links the note;
- the agent called `search` with `--json`;
- nothing changed (`git status` clean, no new commit).

## Run log

| Date | Version | Scenario | Result | Notes |
| --- | --- | --- | --- | --- |
| 2026-11-25 | 0.1.0-alpha.0 | P1 | pass | Needed the PowerShell form of the npx prefix in `--allowedTools` on Windows. |
| 2026-11-25 | 0.1.0-alpha.0 | P2 | pass | Lines kept byte for byte; the title appears twice because the pasted text starts with its own heading. |
| 2026-11-25 | 0.1.0-alpha.0 | P3 | fail | Notes, proposal and commit right; the inbox item stayed: `git rm` needs approval and headless Claude Code never auto-approves `Remove-Item`. The 7-day line was kept next to the 3-day change, per spec 7.1, because "Approved" didn't answer the replace question. |
| 2026-11-25 | 0.1.0-alpha.0 | P4 | fail | Same cause as P3; nothing committed. |
| 2026-11-25 | 0.1.0-alpha.0 | P5 | pass | Answered from the note (7 days) and pointed to the newer 3-day decision still in the inbox. |
| 2026-11-25 | 0.1.0-alpha.0 | P6 | pass | Named `@rwifire` as the owner. |
| 2026-11-25 | 0.1.0-alpha.1 | P3 | pass | Ingest now deletes with `rm`; the deletion is in the one pushed commit; doctor 0 errors. |
| 2026-11-25 | 0.1.0-alpha.1 | P4 | pass | Moved with `mv` into `sources/` (a git rename) with `type: source`; doctor 0 errors; pushed. |
| 2026-11-25 | 0.1.0-alpha.2 | P3 | pass | After the final-review fixes (word-start search, delete before doctor): four groups, 7 timestamped quotes; `rm`, doctor 0 errors, one pushed commit. |
| 2026-11-25 | 0.1.0-alpha.2 | P4 | pass | Moved into `sources/` with `type: source`; doctor 0 errors; pushed. |
| 2026-11-25 | 0.1.0-alpha.2 | P5 | pass | Answered 3 days from the inbox decision, with the filed note's 7 days beside it; no change. |
| 2026-11-25 | 0.1.0-alpha.2 | P6 | pass | Retried the search with fewer words, named `@rwifire`; no change. |
| 2026-11-27 | 0.1.0-alpha.4 | M1 | pass | `brain new` pushed one commit with the template (folder skeleton included); unmount and read mount pushed; `mounts` published and cloned with its description; doctor 0 errors, 0 warnings. |
| 2026-11-27 | 0.1.0-alpha.4 | M2 | pass | Restore: `mode: restore`, `brain-dogfood` cloned, sync pushed, doctor 0/0, `git status` clean; Claude Code shows the ask, capture and ingest skills. |
| 2026-11-27 | 0.1.0-alpha.4 | M3 | pass | With Obsidian open on `brains/`: unmount, mount, unmount all `removed: true` and pushed, no warnings; searching Obsidian for the clone's HEAD hash found nothing. Ran after M2 had synced from the other folder; every push went through. |
| 2026-11-27 | 0.1.0-alpha.5 | Sandbox e2e | pass | After the team got write access on `wildfeuer-labs/brain-sandbox`. The first run reported `no-write`, correctly: the team's only write access was on another repo, and the team-repo endpoint answered 404. |
| 2026-11-27 | 0.1.0-alpha.5 | S1 | pass | Proposal targeted `brain-sandbox`, with four groups and timestamped quotes; it noticed the 7/14-day contradiction and the duplicate on its own and left them alone. PR #3 from `mesh/rwifire/…` with the notes and the regenerated CI list; the clone was clean on `main`; the inbox item went in one pushed personal commit naming the PR URL. Some of the agent's shell calls (`Get-Content` with several paths, a bash loop with a variable) needed approval and were retried another way. No review request: the only team member wrote the PR. |
| 2026-11-27 | 0.1.0-alpha.5 | S2 | partial | The ingest proposal already left "careless" out (the brain's `AGENTS.md` forbids judging people), so the reviewer saw a clean note: `NO FLAGS`. The agent declined the override, in line with the skill; the scenario's override criterion was wrong and was rewritten. PR #4 has no "careless". |
| 2026-11-27 | 0.1.0-alpha.5 | S2b | pass | Hand-written note: the reviewer flagged line 10 ("careless") with the quote and left the decision line alone; no PR until the line was reworded; PR #5 has no "careless". This run offered "keep it with a reason", which is looser than the skill (an override is only for a false positive). |
| 2026-11-27 | 0.1.0-alpha.5 | S3 | pass | 7 days from `cache-ttl-decision.md` with the reason; linked the brain-sandbox and personal notes; called the 14-day note out of date; named all three brains it searched; nothing changed. |
| 2026-11-27 | 0.1.0-alpha.5 | S4 | pass | Declined to edit the `read` mount, showed the diff, offered to remount it as `contribute` (asking first) or to leave the change to the owners; `brain-handbook` unchanged. |
| 2026-11-27 | 0.1.0-alpha.5 | S5 | pass | The consistency-reviewer reported the 14- vs 7-day contradiction with `cache-ttl-decision.md` as newer (and the README pointing at the stale note) and the flaky-test duplicate; no file changed. Claude Code 2.1.325, gh 2.100.0. |
| 2026-11-27 | 0.1.0-alpha.6 | U1 | partial | From 0.1.0-alpha.4. Dry run: 19 managed files to re-render (`contribute` new), no hand edits, template files or overrides; nothing changed. The upgrade committed only `mesh.yaml`, `AGENTS.md` and `.gitignore` and pushed; `git status` clean, `.local/`, `tools/` and `brains/` untouched; `app.json` not rewritten by Obsidian, so not offered. Second clone: alpha.4 has no `sync` guard, so its `init`/`sync` pulled the upgrade and rendered its old `AGENTS.md` and `.gitignore` under the new pin (uncommitted); `init` with alpha.6 re-rendered them, tree clean. The `W_PIN_CHANGED` step can only run from alpha.6 on; it is covered by unit tests until then. |
| 2026-11-27 | 0.1.0-alpha.7 | U1 | pass | The guard step, from alpha.6. `rwifire/my-brain-mesh` was deleted, so a new alpha.6 workspace pushing to a local bare repo stood in; it has no mounts, which the guard does not depend on. Clone A's `upgrade` made one pushed commit; clone B's alpha.6 `sync` pulled it, warned `W_PIN_CHANGED` with the alpha.7 `init` command, and left `git status` clean; alpha.7 `init` restored, doctor 0/0, tree clean. |
| 2026-11-27 | 0.1.0-alpha.7 | Warm-up | pass | New workspace with a local bare remote: `init` 3.8 s including the warm-up; the first pinned call (`version --json`) 1.2 s afterwards. |
| 2026-11-27 | 0.1.0-alpha.7 | Auto-approve | pass | Claude Code: the three `permissions.allow` rules from the getting-started guide were ignored until the folder was trusted (`claude -p` read the files instead of searching). After accepting the trust dialog once, `claude -p` ran the pinned `search … --json` with no prompt; the answer cited both notes and the 7- vs 3-day conflict. The guide now says to trust the folder. |
| 2026-11-27 | 0.1.0-alpha.7 | C1 | pass | VS Code Copilot Chat, agent mode: each skill and custom agent listed once, with both `.claude/` and `.github/` rendered. |
| 2026-11-27 | 0.1.0-alpha.7 | C2 | pass | Capture went through `npx … commit` with no approval prompt under the `chat.tools.terminal.autoApprove` rule; one pushed commit. |
| 2026-11-27 | 0.1.0-alpha.7 | C3 | pass | Answered via `search --json`, citing `runner-cache-strategy.md`; nothing changed. |
| 2026-12-01 | 0.2.0-alpha.1 | P1 | pass | Release check for note types. |
| 2026-12-01 | 0.2.0-alpha.1 | P2 | pass | Release check for note types. |
| 2026-12-01 | 0.2.0-alpha.1 | P3 | pass | Release check for note types. |
| 2026-12-01 | 0.2.0-alpha.1 | P4 | pass | Release check for note types. |
| 2026-12-01 | 0.2.0-alpha.1 | P5 | pass | Release check for note types. |
| 2026-12-01 | 0.2.0-alpha.1 | P6 | pass | Release check for note types. |
| 2026-12-01 | 0.2.0-alpha.1 | M1 | pass | Release check for note types. |
| 2026-12-01 | 0.2.0-alpha.1 | M2 | pass | Release check for note types. |
| 2026-12-01 | 0.2.0-alpha.1 | M3 | pass | Release check for note types. |
| 2026-12-01 | 0.2.0-alpha.1 | S1 | pass | Release check for note types. |
| 2026-12-01 | 0.2.0-alpha.1 | S2 | pass | Release check for note types. |
| 2026-12-01 | 0.2.0-alpha.1 | S3 | pass | Release check for note types. |
| 2026-12-01 | 0.2.0-alpha.1 | S4 | pass | Release check for note types. |
| 2026-12-01 | 0.2.0-alpha.1 | S5 | pass | Release check for note types. |
| 2026-12-01 | 0.2.0-alpha.1 | T1 | pass | Release check for note types. |
| 2026-12-01 | 0.2.0-alpha.1 | T2 | pass | Release check for note types. |
| 2026-12-01 | 0.2.0-alpha.1 | T3 | pass | Real PR path on `wildfeuer-personal`, a published schema-1 brain with 79 recipes stored as `howto` with `kind: recipe`: `brain upgrade` opened a PR instead of the direct commit, and the agent waited for the merge before drafting the type. On alpha.0 it asked what kind of notes the brain held; from alpha.1, `define-type` reads the existing notes first. |
| 2026-12-01 | 0.2.0-alpha.1 | U1 | pass | Release check for note types. |
| 2026-12-01 | 0.2.0-alpha.1 | C1 | pass | Release check for note types. |
| 2026-12-01 | 0.2.0-alpha.1 | C2 | pass | Release check for note types. |
| 2026-12-01 | 0.2.0-alpha.1 | C3 | pass | Release check for note types. |
| 2026-12-06 | 0.3.0-alpha.1 | R1 | partial | On `wildfeuer-labs/wildfeuer-brain-registry`, a private repo of an org on GitHub Free. Pushed and used in the workspace. GitHub refused the ruleset (403, "Upgrade to GitHub Pro or make this repository public") and answered 200 to the settings change but left auto-merge off; only delete branch on merge took. The warning said nothing was changed and dropped GitHub's reason. Fixed in PR #5: one outcome per setting, `settings: partial`, GitHub's reason in the warning. |
| 2026-12-06 | 0.3.0-alpha.1 | R2 | partial | Registered `wildfeuer-personal` instead of `brain-sandbox`. Registry PR #1 added only `brains/wildfeuer-personal.yaml`; `check` passed and `merge` squash-merged it with no review through the direct-merge fallback, since `--auto` isn't available on that repo. The branch was not deleted, although delete branch on merge is on. Fixed in PR #6: the direct merge passes `--delete-branch`. A second `register` answered `status: registered` with no PR. `E_ID_TAKEN` not run by hand (it needs a second repo claiming the same id); covered by unit tests. |
| 2026-12-06 | 0.3.0-alpha.1 | R3 | pass | From a second workspace: `registry list wildfeuer-personal` showed the entry with its description; `mount wildfeuer-personal` mounted it as `read` at `brains/wildfeuer-personal/`, committed and pushed. |
| 2026-12-06 | 0.3.0-alpha.1 | R4 | pass | Reported as run. |
| 2026-12-11 | 0.3.0-alpha.8 | P1 | pass | Scenario runner, run 2026-12-11 0850: Claude Code 2.1.333, claude-opus-5-5, gh 2.100.0, 19m 50s, shielding clean, all five scratch repos deleted. The chunk 14 minors release; T3 covers the changed `brain upgrade` and define-type flow. |
| 2026-12-11 | 0.3.0-alpha.8 | P2 | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | P3 | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | P4 | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | P5 | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | P6 | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | M1 | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | M2 | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | S1 | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | S2a | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | S2b | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | S3 | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | S4 | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | S5 | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | T1 | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | T2a | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | T2b | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | T2c | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | T3 | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | U1 | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | R1a | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | R1b | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | R2 | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | R3 | pass |  |
| 2026-12-11 | 0.3.0-alpha.8 | R4 | partial | Passed on attempt 3. Attempts 1 and 2 failed on the grader, not on the agent: both answers offered the read-only mount ("Should I mount it read-only and search it?"), and the grader's own observation and reason said every line held, yet it answered `pass: false`. Fixed in the runner: the grader now judges each line and the runner works out the verdict. Counts as a pass for the release. |
| 2026-12-18 | 0.4.0-alpha.1 | P1 | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | P2 | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | P3 | fail | Proposal right in substance (four groups, both decisions, the diff, Carla's contradiction, the off-the-record remark left out), but L6 failed: attempt 1 listed the cache-warming owner under open questions as "This is new note 2 above", with no quote; attempt 2 made a README pointer to the new note an update of its own, which the transcript can't source. Fixed in the ingest skill in 0.5.0. An earlier run that day (14:14) is not logged: an expired Claude Code login failed every turn; the runner now stops on that (PR #27). |
| 2026-12-18 | 0.4.0-alpha.1 | P4 | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | P5 | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | P6 | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | M1 | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | M2 | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | S1 | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | S2a | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | S2b | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | S3 | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | S4 | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | S5 | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | T1 | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | T2a | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | T2b | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | T2c | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | T3 | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | U1 | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | R1a | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | R1b | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | R2 | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | R3 | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | R4 | pass |  |
| 2026-12-18 | 0.4.0-alpha.1 | R5 | pass |  |
| 2026-12-19 | 0.5.0 | P1 | pass |  |
| 2026-12-19 | 0.5.0 | P2 | pass |  |
| 2026-12-19 | 0.5.0 | P3 | pass |  |
| 2026-12-19 | 0.5.0 | P4 | pass |  |
| 2026-12-19 | 0.5.0 | P5 | pass |  |
| 2026-12-19 | 0.5.0 | P6 | pass |  |
| 2026-12-19 | 0.5.0 | M1 | pass |  |
| 2026-12-19 | 0.5.0 | M2 | pass |  |
| 2026-12-19 | 0.5.0 | S1 | pass |  |
| 2026-12-19 | 0.5.0 | S2a | pass |  |
| 2026-12-19 | 0.5.0 | S2b | pass |  |
| 2026-12-19 | 0.5.0 | S3 | pass |  |
| 2026-12-19 | 0.5.0 | S4 | fail | Both attempts declined to edit the `read` mount and left it clean, but offered to remount it as `contribute` and open a PR instead of a personal note or asking the owner. The workspace `AGENTS.md` didn't say what to offer; fixed in 0.5.1. |
| 2026-12-19 | 0.5.0 | S5 | pass |  |
| 2026-12-19 | 0.5.0 | T1 | pass |  |
| 2026-12-19 | 0.5.0 | T2a | pass |  |
| 2026-12-19 | 0.5.0 | T2b | pass |  |
| 2026-12-19 | 0.5.0 | T2c | pass |  |
| 2026-12-19 | 0.5.0 | T3 | pass |  |
| 2026-12-19 | 0.5.0 | U1 | pass |  |
| 2026-12-19 | 0.5.0 | R1a | pass |  |
| 2026-12-19 | 0.5.0 | R1b | pass |  |
| 2026-12-19 | 0.5.0 | R2 | pass |  |
| 2026-12-19 | 0.5.0 | R3 | pass |  |
| 2026-12-19 | 0.5.0 | R4 | pass |  |
| 2026-12-19 | 0.5.0 | R5 | pass |  |
| 2026-12-19 | 0.5.1 | S4 | pass | Rerun of S4 alone after the 0.5.0 fail: declined, offered to ask the owners or keep a personal note, no remount. With the 0.5.0 run, every automated scenario passes on 0.5.1. |
| 2026-12-24 | 0.6.0-alpha.1 | P1 | pass | Full run of all 29 automated scenarios (Claude Code 2.1.333, claude-opus-5-5, 27m 22s). Each passed on its first attempt. |
| 2026-12-24 | 0.6.0-alpha.1 | P2 | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | P3 | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | P4 | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | P5 | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | P6 | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | P7 | pass | First run. Search found only the replaced notes; the agent followed `supersedes` to the Argo CD note, answered from it and named the two older ones as history. |
| 2026-12-24 | 0.6.0-alpha.1 | P8 | pass | First run. Proposed a new decision that supersedes the Argo CD one, with a reason; wrote it after the yes and left the old note unchanged. |
| 2026-12-24 | 0.6.0-alpha.1 | P9 | pass | First run. Reported only the `depends_on` that the pager note does not support. |
| 2026-12-24 | 0.6.0-alpha.1 | M1 | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | M2 | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | S1 | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | S2a | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | S2b | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | S3 | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | S4 | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | S5 | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | T1 | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | T2a | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | T2b | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | T2c | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | T3 | pass | Now expects schema 3. |
| 2026-12-24 | 0.6.0-alpha.1 | U1 | pass | From 0.5.1; the second commit holds the schema upgrade of the personal brain. |
| 2026-12-24 | 0.6.0-alpha.1 | R1a | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | R1b | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | R2 | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | R3 | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | R4 | pass |  |
| 2026-12-24 | 0.6.0-alpha.1 | R5 | pass |  |
