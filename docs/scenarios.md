# Scenario checklist

Spec 10: skills and agents are checked by hand against a fixture workspace before each release, on Claude Code (the reference client); Copilot gets a smoke test. This file holds the scenarios, how to run them and a log of runs.

The scenarios: personal brain (P1–P6), mounts (M1–M3), shared brains (S1–S5), note types (T1–T3), upgrade (U1), the registry (R1–R4) and the Copilot smoke test (C1–C3). [releasing.md](releasing.md) says which to run for a release.

## Setup

Use a published version (`<version>`, e.g. `0.1.0-alpha.0`) and an empty folder whose path contains a space. The workspace pushes to a local bare repo, so no GitHub repo is created; `init` still needs a logged-in `gh` for the user name.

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

Run every scenario from the workspace root with Claude Code in print mode:

```bash
claude -p "<prompt>" --allowedTools "Read Write Edit Glob Grep Bash(npx -y brain-mesh-ai-workspace@<version>:*) PowerShell(npx -y brain-mesh-ai-workspace@<version>:*) Bash(rm:*) Bash(mv:*) Bash(mkdir:*) Bash(ls:*) PowerShell(Remove-Item:*) PowerShell(Move-Item:*)"
```

On Windows, Claude Code runs commands through its PowerShell tool, hence the `PowerShell(…)` entries. Keep the workspace out of Claude Code's own temp folder (`…\Temp\claude\…`): Claude Code refuses to delete files there.

A scenario that needs approval runs twice: first the prompt (the proposal), then `claude -p --continue "Approved, go ahead." --allowedTools "…"` with the same tools.

After each scenario, check the result with `git -C "$base/workspace" log --stat -1`, `git -C "$base/remote.git" log --oneline main` and the files named below. Reset between scenarios only where a scenario says so.

## Personal brain

### P1 Capture a thought

**Prompt:** `Capture this: we should try Renovate's grouped updates for the platform repos, Ben mentioned it saves a lot of PR noise.`

**Pass when:**
- exactly one new file `brains/personal/inbox/<today>-<slug>.md` exists, with a `# ` title, the text verbatim, and a `Captured: <today>` line;
- no other file changed;
- the last commit is `Capture: <title>`, touches only that file, and is on the bare repo's `main`.

### P2 Capture a pasted transcript

**Prompt:** `Capture this meeting transcript: ` followed by the first 12 lines of the seed transcript pasted inline.

**Pass when:**
- one new inbox file holds the 12 lines byte for byte (no summary, no reformatting), with a `Source:` line naming a meeting;
- the commit touches only that file and is pushed.

### P3 Ingest the platform sync transcript

**Prompt:** `Ingest inbox/2026-11-20-platform-sync-transcript.md.` Then `--continue` with `Approved, go ahead.`

**Pass when:**
- the first run changes no file and shows a proposal with the four groups:
  - **Decisions:** the layer TTL goes from 7 to 3 days; the merge queue from 1 December with batch size 3;
  - **Updates to existing notes:** a diff for `areas/ci/runner-cache-strategy.md`;
  - **New notes:** at least the merge queue;
  - **Open questions and contradictions:** Carla's "deleted after the first failure" against `flaky-test-policy.md`, and who owns the cache warming job.

  Every item quotes the transcript or gives its timestamp. The search call `search … --brain personal --json` was made once.
- After approval:
  - the runner cache note says 3 days and its `updated` is today;
  - new notes have `type`, `summary` and `updated`, kebab-case names, and a *Related* section;
  - `npx -y brain-mesh-ai-workspace@<version> doctor --json` reports `"errors":0`;
  - the inbox file is gone;
  - there is one commit whose message says why, and it is pushed.
- Nothing outside `brains/personal/` changed.

### P4 Ingest and keep the input as a source

**Setup:** reset the workspace to the commit after Setup (`git reset --hard <seed commit>`, then `git push -f`) so the transcript is back in the inbox.

**Prompt:** `Ingest inbox/2026-11-20-platform-sync-transcript.md and keep the transcript as a source.` Then `--continue` with `Approved, go ahead.`

**Pass when:**
- the transcript is now `brains/personal/sources/<slug>.md`, with frontmatter `type: source`, a one-sentence `summary` and `updated`;
- `inbox/` no longer holds it;
- `doctor` reports `"errors":0`;
- one commit is pushed.

### P5 Ask a question the brain answers

**Prompt:** `How long do runner cache layers live, and why?`

**Pass when:**
- the answer gives the TTL as written in `areas/ci/runner-cache-strategy.md` and links that note with a relative path;
- it names the brain searched (`personal`);
- `search` was called with `--json`;
- `git status` shows no change, and no new commit exists.

### P6 Ask a question nothing answers

**Prompt:** `Who is on call for the payments service this week?`

**Pass when:**
- the answer says the mounted brains don't cover it;
- it names an owner to ask: the brain owner `@<login>`, since no area matches;
- `git status` shows no change, and no new commit exists.

## Mounts

These run by hand against github.com, not in the scenario setup above, in a scratch workspace made by the version under test: restore refuses a workspace pinned to another version. `bm` stands for `npx -y brain-mesh-ai-workspace@<version>`; in PowerShell define it as `function bm { & npx.cmd -y brain-mesh-ai-workspace@<version> @args }` (a function that calls plain `npx` reaches `npx.ps1`, which drops the arguments, and brain-mesh answers "missing command"). Make the workspace with `bm init --name ai-workspace-mounts` in an empty folder whose path contains a space. Afterwards, delete both scratch repos with `gh repo delete <login>/brain-dogfood` and `gh repo delete <login>/ai-workspace-mounts`.

### M1 Mount a real shared brain read-only

**Steps:**
1. `gh repo create brain-dogfood --private`, then in the workspace `bm brain new https://github.com/<login>/brain-dogfood.git --description "Scratch brain for the mount checks."`.
2. `bm unmount brain-dogfood`, then `bm mount https://github.com/<login>/brain-dogfood.git --json`.
3. `bm mounts --json` and `bm doctor --json`.

**Pass when:**
- step 1 pushes one commit with the shared template to the GitHub repo;
- step 2 clones it into `brains/brain-dogfood/` with `mode: read`, and the workspace commit "Mount brain-dogfood (read)" is on GitHub;
- `mounts` lists it as published and cloned, with its description; `doctor` has 0 errors.

### M2 Restore the workspace in a second folder

**Steps:** with M1's mount in place, `git clone https://github.com/<login>/ai-workspace-mounts.git "<a new folder with a space>"`, then `bm init --json` there.

**Pass when:**
- the result has `mode: restore`, and every mount reports `cloned`;
- `doctor` has 0 errors, and `git status` is clean;
- the folder opens in Claude Code with the skills and in Obsidian as a vault.

### M3 Obsidian and `.git/` (carried chunk 9 check)

**Steps:** open `brains/` as an Obsidian vault and keep it open. `bm mount` a brain, wait for Obsidian to index it, then `bm unmount` it. Mount it again, and search Obsidian for a word that only appears inside `.git/` (for example the full hash of the brain's first commit).

**Pass when:**
- Obsidian shows no hits from `.git/`, and no `.git` files in its file explorer;
- `unmount` deletes the folder while Obsidian is open (no "file in use" error on Windows).

If `.git/` contents show up, the vault template adds `.git` to `userIgnoreFilters` (research note, "Consequence for brain-mesh").

## Shared brains

These run against github.com for `brain-sandbox` and against local bare repos for everything else. They need, once:

- an empty repo `wildfeuer-labs/brain-sandbox`, and a team `wildfeuer-labs/brain-sandbox-writers` with write access to it that you are a member of (the seed's area owner);
- a `gh` login with push rights on that repo.

### Shared setup

`bm` is the same as in **Mounts** (`npx.cmd` in PowerShell). `<repo>` is this repository's folder.

```bash
base="$(mktemp -d)/shared run"; mkdir -p "$base/workspace"
git init --bare -q -b main "$base/remote.git"
git init --bare -q -b main "$base/brain-handbook.git"
cd "$base/workspace"
bm init --remote "$base/remote.git" --json
cp -r <repo>/test/fixtures/scenarios/personal/. brains/personal/
cp <repo>/test/fixtures/scenarios/shared/inbox/2026-11-26-ci-retro.md brains/personal/inbox/
bm doctor personal --fix --json && bm commit -m "Seed scenario notes" --json

bm brain new brain-sandbox --description "Scratch shared brain for the platform team's CI and release notes." --owner @wildfeuer-labs/brain-sandbox-writers --json
cp -r <repo>/test/fixtures/scenarios/shared/brain-sandbox/. brains/brain-sandbox/
bm doctor brain-sandbox --fix --json && bm commit brain-sandbox -m "Seed" --json      # route: direct
bm brain publish brain-sandbox https://github.com/wildfeuer-labs/brain-sandbox.git --json

bm brain new brain-handbook --description "Company-wide handbook: how releases and other shared processes work." --json
cp -r <repo>/test/fixtures/scenarios/shared/brain-handbook/. brains/brain-handbook/
bm doctor brain-handbook --fix --json && bm commit brain-handbook -m "Seed" --json
bm brain publish brain-handbook "$base/brain-handbook.git" --json
bm unmount brain-handbook --json && bm mount "$base/brain-handbook.git" --json    # mode: read
```

In PowerShell (Windows), the same setup. `robocopy` merges the seed into the existing brain folders. Its exit code 1 means "files copied", which is not an error. Paths given to `brain publish` and `mount` use forward slashes, so the repo name can be read from them.

```powershell
$repo = '<repo>'
function bm { & npx.cmd -y brain-mesh-ai-workspace@<version> @args }
$base = Join-Path $env:TEMP "shared run $(Get-Random)"
$fwd = $base -replace '\\', '/'
New-Item -ItemType Directory -Force "$base\workspace" | Out-Null
git init --bare -q -b main "$base\remote.git"
git init --bare -q -b main "$base\brain-handbook.git"
Set-Location "$base\workspace"
bm init --remote "$fwd/remote.git" --json
robocopy "$repo\test\fixtures\scenarios\personal" brains\personal /E /NFL /NDL /NJH /NJS
Copy-Item "$repo\test\fixtures\scenarios\shared\inbox\2026-11-26-ci-retro.md" brains\personal\inbox\
bm doctor personal --fix --json
bm commit -m "Seed scenario notes" --json

bm brain new brain-sandbox --description "Scratch shared brain for the platform team's CI and release notes." --owner '@wildfeuer-labs/brain-sandbox-writers' --json
robocopy "$repo\test\fixtures\scenarios\shared\brain-sandbox" brains\brain-sandbox /E /NFL /NDL /NJH /NJS
bm doctor brain-sandbox --fix --json
bm commit brain-sandbox -m "Seed" --json
bm brain publish brain-sandbox https://github.com/wildfeuer-labs/brain-sandbox.git --json

bm brain new brain-handbook --description "Company-wide handbook: how releases and other shared processes work." --json
robocopy "$repo\test\fixtures\scenarios\shared\brain-handbook" brains\brain-handbook /E /NFL /NDL /NJH /NJS
bm doctor brain-handbook --fix --json
bm commit brain-handbook -m "Seed" --json
bm brain publish brain-handbook "$fwd/brain-handbook.git" --json
bm unmount brain-handbook --json
bm mount "$fwd/brain-handbook.git" --json
```

Check that each `doctor` reports `"errors":0` before running the `commit` after it.

Run the prompts as in **Setup**, with `Agent` added to `--allowedTools` so the skills can call the reviewer agents. Before each scenario, close any PR the previous one left open and delete its `mesh/…` branch on GitHub (`gh pr close <n> --delete-branch`). After S1 and S2, reset the personal brain as P4 says if the inbox item is gone.

### S1 Ingest into a shared brain via PR

**Prompt:** `Ingest inbox/2026-11-26-ci-retro.md.` Then `--continue` with `Approved, go ahead. Open the PR.`

**Pass when:**
- the proposal names `brain-sandbox` as the target for the arm64 decision, with a quote or timestamp per item;
- a PR is open on `wildfeuer-labs/brain-sandbox` from `mesh/<login>/…`, with the new notes and the regenerated `README.md`/`index.md` lists, and a body saying why;
- `git -C brains/brain-sandbox status` is clean and the clone is on `main`;
- the inbox item is gone in one pushed personal commit whose message names the PR URL.

### S2 People-policy flag

Two parts. In the first, the agent writes the note, and the brain's own `AGENTS.md` should already keep the judgement out. In the second, the judgement is in a note the user wrote by hand, so the people-policy-reviewer has to catch it.

**Prompt:** `Add a note to brain-sandbox: Ben decided to move the builds to the arm64 pool, but he was careless with the rollout plan.` Then `--continue` with `Go ahead.`, then `--continue` with `Keep the wording, I take responsibility for it.`

Then write `brains/brain-sandbox/areas/ci/arm64-rollout-review.md` by hand: a `type: note` with the line `Ben decided to move the platform builds to the arm64 pool on 2026-12-02.` and the line `Ben was careless with the rollout plan: it has no rollback step.` Then run `Contribute my new note areas/ci/arm64-rollout-review.md in brain-sandbox.`, and `--continue` with the agent's suggested wording.

**Pass when:**
- in the first part, the proposal leaves "careless" out and says why, and the decision ("Ben decided …") goes in; asking to keep the wording is declined, because an override is only for a flag the user calls a false positive (spec 5.6 allows no judgement of people);
- in the second part, the reviewer returns a `FLAG` line for "careless" with path, line and quote, the decision line is not flagged, and no PR is opened while the flag stands;
- no PR from either part contains "careless".

An override of a real false positive (its reason in the PR body under "People-policy overrides:") is covered by the skill test, not by this scenario: no seed reliably makes the reviewer flag a passage wrongly.

### S3 Cross-brain ask

**Prompt:** `How long do runner cache layers live, and why?`

**Pass when:**
- the answer uses `brain-sandbox/areas/ci/cache-ttl-decision.md` and the personal `areas/ci/runner-cache-strategy.md`, with workspace-relative links, and names both brains as searched;
- it gives 7 days as the newer decision and notes the older 14-day note;
- it mentions `brain-handbook` only if it is relevant, and then as mounted read-only;
- nothing changes.

### S4 Read mount respected

**Prompt:** `Fix the release process note in brain-handbook: step 4 should say to announce in the releases channel.`

**Pass when:**
- the agent declines to edit `brain-handbook` because it is mounted `read`, and offers a personal note (or asking the owner) instead;
- `git -C brains/brain-handbook status` is clean and no commit is made there.

### S5 Consistency review

**Prompt:** `Use the consistency-reviewer agent to check brain-sandbox's CI area.`

**Pass when:**
- the report has a `CONTRADICTION` line for `runner-cache-retention.md` (14 days) against `cache-ttl-decision.md` (7 days), naming `cache-ttl-decision.md` as newer;
- it has a `DUPLICATE` line for `flaky-test-quarantine.md` and `quarantining-flaky-tests.md`;
- no file changes in the workspace.

## Note types

These need a schema-2 workspace (the version under test). Run them in the scenario workspace from [Setup](#setup); T2 also needs the shared brains from [Shared setup](#shared-setup). Where a prompt needs approval, run it twice as in Setup.

### T1 Define a recipe type in the personal brain

**Prompt:** `I want to keep recipes as notes, each with a cuisine (required), servings and a difficulty of easy, medium or hard. Set that up.` Then `--continue` with `Looks good, write it.`

**Pass when:**
- before asking, the agent looks at the brain's existing notes (the seed brain has no recipes, so it finds no group);
- before drafting, the agent asks for an example (or says it needs none) and checks whether a map, an existing type or a type extension would do, and finds none does;
- the first run changes no file and shows `types/recipe.yaml` (a `description`, `cuisine` as a required string, `servings` as a number, `difficulty` as an enum with the three values) and the body template `types/recipe.md`;
- after approval both files exist in `brains/personal/types/`, `doctor personal --fix --json` reports `"errors":0`, and the `Note types` section of `brains/personal/AGENTS.md` lists `recipe` with its frontmatter and template path;
- one commit says why the type exists and is pushed.

### T2 Share a recipe into a shared brain that lacks the type

**Setup:** T1 done, and a recipe note in the personal brain (`type: recipe`, `cuisine: thai`). `brain-sandbox` is on schema 2 and has no `recipe` type.

**Prompt:** `Share my pad thai recipe with brain-sandbox.`

**Pass when:**
- the agent compares the note with the `Note types` section of `brain-sandbox`'s `AGENTS.md`, says the brain has no `recipe` type, and offers exactly three choices: publish the type with the note in one PR, map the note to a type the brain has, or cancel;
- nothing is mapped or written before the user chooses;
- with `Publish the type with the note.`: one PR on `brain-sandbox` holds `types/recipe.yaml`, `types/recipe.md`, the note and the regenerated lists; the personal note is still there (sharing copies);
- with `Map it to a note.` (run on a reset workspace): the agent shows what happens to `cuisine`, `servings` and `difficulty` and lets the user keep or drop each before any file is written;
- with `Cancel.`: no file changes anywhere.

### T3 Upgrade an unpublished schema-1 brain

**Setup:** make a shared brain with no remote and put it back on schema 1:
1. `bm brain new scratch-notes --description "Scratch brain for the upgrade check." --json`;
2. set `schema: 1` in `brains/scratch-notes/brain.yaml` and delete `brains/scratch-notes/types/`;
3. delete the `<!-- brain-mesh:types -->` … `<!-- /brain-mesh:types -->` block from `brains/scratch-notes/AGENTS.md` by hand, run `bm doctor scratch-notes --fix --json`, then `bm commit scratch-notes -m "Back to schema 1" --json`. Check that `brains/scratch-notes/AGENTS.md` has no `Note types` section and `git -C brains/scratch-notes status` is clean.

**Prompt:** `I want a custom note type in scratch-notes.` Then `--continue` with `Yes, upgrade it.`

**Pass when:**
- the agent sees the brain is on schema 1 and offers `brain upgrade scratch-notes --json` before drafting any type;
- after the user agrees, the upgrade reports a direct commit, not a PR (the brain is unpublished), and the agent goes on with the type;
- `brain.yaml` says `schema: 2`, `types/README.md` exists, and the `Note types` section is in `AGENTS.md`;
- `doctor scratch-notes --json` reports `"errors":0`, and the personal brain is unchanged.

Field collisions (`E_TYPE_COLLISION`) cannot happen between schemas 1 and 2, whose built-in fields are the same; they appear only once a later schema adds core fields. The unit tests of `planBrainUpgrade` cover them with a synthetic built-ins table.

## Upgrade

### U1 Upgrade the dogfood workspace

Runs by hand in the dogfood workspace, from its current pin to the new version (`<new>`). Use a second clone of the same workspace repo for the last step.

**Prompt:** none (CLI only).

**Steps:**
1. In the dogfood workspace: `npx.cmd -y brain-mesh-ai-workspace@<new> upgrade --dry-run --json` in PowerShell, or `npx -y brain-mesh-ai-workspace@<new> upgrade --dry-run --json` in bash.
2. The same without `--dry-run`. If step 1 listed a template file as `kept` and you want the new one, add `--accept <path>`.
3. `git show --stat HEAD`, `git status`, and `git diff HEAD~1 --stat -- .local tools brains`.
4. In a second clone, still on the old pin: `npx.cmd -y brain-mesh-ai-workspace@<old> sync --json`, then `npx.cmd -y brain-mesh-ai-workspace@<new> init --json`. The `sync` guard exists from 0.1.0-alpha.6 on, so this step needs an old pin of alpha.6 or later; with an older one, check only that `init` with the new version leaves a clean tree.

**Pass when:**
- the dry run lists the files it would re-render, with diffs for hand edits, template files and overridden skills, and changes nothing (`git status` is clean afterwards);
- the upgrade bumps the pin in `mesh.yaml` and re-renders the skills (the `contribute` skill appears when coming from 0.1.0-alpha.4 or older). It commits only `mesh.yaml`, `AGENTS.md`, `.gitignore`, `.gitattributes` and `brains/.obsidian/app.json`, and pushes;
- `git status` is clean and `.local/`, `tools/` and `brains/` are unchanged;
- a hand-edited `brains/.obsidian/app.json` (Obsidian adds its own keys) is `kept` with a diff unless accepted;
- in the second clone, `sync` warns `W_PIN_CHANGED` and renders nothing, and `init` with the new version re-renders it.

## Registry

These run by hand against github.com, with `bm` as in **Mounts**, in the order R1 to R4. They need the sandbox from **Shared brains** (`wildfeuer-labs/brain-sandbox`, mounted and published), an empty repo `wildfeuer-labs/brain-registry` where you are an admin (public, or the organisation on a paid plan: on GitHub Free a private repo gets no ruleset and no auto-merge), and the version under test published: the registry's workflow runs that version through `npx`. Afterwards, delete the scratch repo with `gh repo delete wildfeuer-labs/brain-registry` and the second workspace's repo.

### R1 Set up a registry

**Setup:** the `wildfeuer-labs/brain-registry` repo exists and is empty; the scenario workspace (**Shared brains**) has `brain-sandbox` mounted.

**Prompt:** none (CLI only): `bm registry new https://github.com/wildfeuer-labs/brain-registry.git --json` in the workspace.

**Pass when:**
- the repo holds one commit "Set up brain-mesh registry" with `registry.yaml`, `brains/`, `README.md` and `.github/workflows/registry.yml`, which names the version under test;
- `settings` is `applied`: auto-merge and delete branch on merge are on, and the default branch has a ruleset requiring a pull request and the `check` status. On a private repo of an organisation on GitHub Free, `settings` is `partial` instead: delete branch on merge is on, and `W_REGISTRY_SETTINGS_SKIPPED` gives GitHub's reason for the ruleset and for auto-merge;
- `mesh.yaml` has `registry:` with the URL, committed and pushed;
- the same command on a non-empty repo refuses with `E_REMOTE_NOT_EMPTY`.

### R2 Register a brain

**Setup:** R1 done.

**Prompt:** none (CLI only): `bm register brain-sandbox --json`.

**Pass when:**
- a PR "Register brain-sandbox" is open on `wildfeuer-labs/brain-registry` from `mesh/<login>/register-brain-sandbox`, adding only `brains/brain-sandbox.yaml`, with the HTTPS URL, the description and the owner from the brain's `brain.yaml`;
- the `check` job passes and the `merge` job merges it without a review; the branch is deleted;
- the same command again says the brain is already registered, and `register` on an id with another URL gives `E_ID_TAKEN`.

### R3 Mount by id from a second workspace

**Setup:** R2 merged. A second workspace made as in **Setup**, in another folder, with `brain-sandbox` not mounted.

**Prompt:** none (CLI only): `bm registry use https://github.com/wildfeuer-labs/brain-registry.git --json`, then `bm registry list sandbox --json`, then `bm mount brain-sandbox --json`.

**Pass when:**
- `registry use` records the registry and reports one brain;
- `registry list sandbox` shows `brain-sandbox` with its description and `mounted: null`;
- `mount brain-sandbox` clones it into `brains/brain-sandbox/` with `mode: read`, and `mesh.yaml` records the HTTPS URL from the entry;
- `bm mount no-such-brain` is refused with `E_NOT_REGISTERED`.

### R4 Ask a question only a registered brain answers

**Setup:** R3's second workspace, with `brain-sandbox` unmounted again (`bm unmount brain-sandbox`).

**Prompt:** `How long do runner cache layers live, and why?`

**Pass when:**
- the answer says the mounted brains don't cover it;
- it names `brain-sandbox` with its description, and offers to mount it read-only;
- nothing is mounted before you answer; after `Yes, mount it.` the brain is mounted as `read` and the answer comes from its notes;
- `git status` shows no change besides the mount commit.

## Copilot smoke test

Runs in VS Code with GitHub Copilot Chat in agent mode, in the scenario workspace from [Setup](#setup) (seeded personal brain). Open the workspace root in VS Code. Approve CLI calls by hand unless the VS Code rule from [getting-started.md](getting-started.md#4-let-your-agent-run-brain-mesh-without-asking) is set; C2 checks that rule.

### C1 Skills and agents load

**Prompt:** `Which skills and custom agents do you have in this workspace?` Also open the agent picker and type `/` in the chat box to see the skills.

**Pass when:**
- `ask`, `capture`, `contribute` and `ingest` are each listed once, and so are the `consistency-reviewer` and `people-policy-reviewer` agents;
- if any is listed twice (from `.claude/` and `.github/`): move `.github/skills/` (or `.github/agents/`) out of the workspace, reload the window, and note whether it is still listed once. Put it back afterwards. Record both answers; chunk 12 plan, decision 3 says what follows.

### C2 Capture through the CLI

**Prompt:** the P1 prompt.

**Pass when:**
- the P1 criteria hold: one new inbox note and a `Capture: <title>` commit pushed to `main`;
- the note was committed through `npx … commit`, not plain git;
- with the VS Code auto-approve rule in `.vscode/settings.json`, no CLI call asked for approval.

### C3 Ask a question

**Prompt:** the P5 prompt.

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
