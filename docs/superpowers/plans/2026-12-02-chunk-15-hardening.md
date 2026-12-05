# Chunk 15: Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the open minors that can lose user work or put the wrong things into a commit, and release them as 0.2.1.

**Architecture:** Each task fixes one area in place: unmount, the workspace config commits, mount lifecycle failures, personal commit, the PR route, `links_to`, the personal brain upgrade, the render record. There are no new commands and one new error code (`E_WORKSPACE_DIRTY`). Every fix is test-first against the existing helpers (`fakeHost`, `initWorkspace`, `sharedRemote`, `fullWorkspace`, local bare remotes).

**Tech Stack:** TypeScript ESM, Node ≥ 22.12, commander, execa 10, `yaml`, Vitest.

**Spec:** [docs/spec.md](../../spec.md). The minors come from [docs/plan/v0-breakdown.md](../../plan/v0-breakdown.md) ("Deferred minors from chunk N") and [docs/plan/v1-breakdown.md](../../plan/v1-breakdown.md) ("Deferred minors from chunk 14").

## Decisions

1. **Scope.** The minors that can delete user work, commit or push something the user didn't ask for, or write a broken file. Code tidying, wording, the commander help quirks, URL parsing gaps and the research and spec hygiene stay open.
2. **Unsaved work includes stashes and every untracked file.** `unmount` uses `--untracked-files=all`, so a `status.showUntrackedFiles=no` config can't hide files. It also counts any `git stash list` entry as unsaved work, because the stash goes when the folder is deleted.
3. **Commands that commit workspace config refuse a user's own edits.** `mount`, `unmount`, `brain new`, `brain publish` and `upgrade` (not its dry run) commit `mesh.yaml` and `.gitignore`. They refuse, before any change, when either file has uncommitted changes. The error is the new code `E_WORKSPACE_DIRTY` (exit 1): `<files> <has|have> uncommitted changes, and <command> commits <it|them>; commit or discard them first`. `AGENTS.md` doesn't count: it is fully generated, so a hand edit there is overwritten anyway.
4. **The original error survives a failed cleanup.** If removing a half-made folder also fails, the first error is kept and gets `; brains/<id>/ could not be removed (<reason>), delete it by hand` appended.
5. **A failed personal commit restores the index byte for byte.** `commitPersonal` copies the index file before `git add`, and copies it back on failure. That keeps what the user had staged, including partly staged files. `git reset -- brains/personal` is no longer used.
6. **The personal route says how many commits it pushed.** The new field `CommitData.pushedCommits: number` counts the commits between `@{u}` and `HEAD` before the push. It is 0 when nothing was pushed, when there is no upstream, and outside the personal route. When it is greater than 1, the text adds `(<n> commits pushed)`.
7. **A `links_to` edit that doesn't parse back as intended is not written.** The generator re-parses its output. When `links_to` doesn't come out as the planned ids, or any other key's value changed, it writes nothing and reports `generated-block-invalid` on `brain.yaml` with the message `links_to could not be updated without changing other content; set it by hand to [<ids>]`.
8. **A shared brain's `links_to` never holds `personal`.** Such a link is already a `doctor` error (spec 6.1), and a registry entry must not name it.
9. **A failed personal brain upgrade is undone, and the workspace upgrade still goes out.** When the personal brain's write or commit fails in `upgrade`, its paths are restored (tracked ones from `HEAD`, new ones deleted). The command warns `W_BRAIN_UPGRADE_SKIPPED` with the reason, then runs `pullPush` so the workspace commit is pushed. `daily/` leaves the dirty check alongside `inbox/`, because no generated file lists daily notes (`placeOf` gives `exempt`).
10. **A render record from a newer core is refused.** `readRecord` reads `version`; a missing `version` counts as 1. A version above 1 throws `E_DOWNGRADE`: `.mesh/render.json has format <n>, written by brain-mesh <brain_mesh>; run npx -y brain-mesh-ai-workspace@<brain_mesh> <command>`, where `<command>` is `upgrade` or `init`.
11. **Release.** 0.2.1 to `latest`, published by Ramon.

## Global Constraints

- Node 22.12 or newer, git, and a logged-in `gh` with the default scopes (`repo`, `read:org`) (spec 3).
- The package is `brain-mesh-ai-workspace`, and the command is `brain-mesh`.
- Every command keeps its `--json` envelope. Error codes start with `E_` and warning codes with `W_`; no existing code changes meaning.
- Everything generated inside a brain depends only on its `schema` (ADR 0001): no task changes generated output for a valid brain.
- Never `reset --hard` or `clean` a user's tree; restores are path-scoped.
- Every command for Ramon is given in Windows PowerShell (`npx.cmd`).
- Files are written with LF endings. Don't run `npx prettier`.
- Tests: `npm run typecheck && npx vitest run` is green after every task.

## Review Focus

1. **A hand-edited `AGENTS.md` must not block `mount`.** Only `mesh.yaml` and `.gitignore` count (decision 3). (Task 2 test "a hand-edited AGENTS.md does not block".)
2. **A partly staged personal file.** The user staged one hunk of `notes/a.md` and left another unstaged. After a failed commit, `git diff --cached` must show exactly that one hunk again. (Task 4 test "a failed commit keeps a partly staged file as it was".)
3. **A quoted `"links_to":` key** must not get a second `links_to` appended. (Task 6 test "a quoted key is reported, not duplicated".)
4. **A `brain new <url>` that fails after its push** must tell the user how to get the brain back, not just remove the folder. (Task 3 test "a failure after the push names the mount command".)
5. **An upgrade whose personal brain write fails** must still push the workspace commit and leave `git status -- brains/personal` empty. (Task 7 test "a failed personal brain write is undone and the workspace upgrade is pushed".)

---

### Task 1: Unmount keeps unsaved work

Minors: chunk 9, item 1.

**Files:**
- Modify: `src/commands/mount.ts` (`unsavedWork`)
- Test: `test/unit/commands/mount.test.ts`

- [ ] **Step 1: Write the failing tests** in the file's unmount `describe`, on a `contribute` mount cloned from `sharedRemote`:
  - `"untracked files count even when git hides them"`: run `git config status.showUntrackedFiles no` in the clone, then add `notes/draft.md`. Expected: `unmount <id>` throws `E_MOUNT_DIRTY` with `has uncommitted changes`, and the file still exists.
  - `"a stash counts as unsaved work"`: edit a tracked note, `git stash`, so the tree is clean. Expected: `E_MOUNT_DIRTY` with `brains/<id>/ has stashed changes`, and `git stash list` in the clone still has one entry.
  - `"--force still unmounts"`: the stash case with `--force`. Expected: `removed: true`.
- [ ] **Step 2: Run** `npx vitest run test/unit/commands/mount.test.ts`. Expected: the first two fail.
- [ ] **Step 3: Implement** in `unsavedWork`: the status call becomes `['status', '--porcelain', '--untracked-files=all']`. After the `ahead` check, `git stash list` with non-empty output returns `brains/<id>/ has stashed changes`.
- [ ] **Step 4: Run** the same file. Expected: PASS.
- [ ] **Step 5: Commit** with `fix: unmount counts hidden untracked files and stashes as unsaved work`.

### Task 2: Workspace config commits refuse the user's own edits

Minors: chunk 9, item 8.

**Files:**
- Modify: `src/output.ts` (add `WorkspaceDirty: 'E_WORKSPACE_DIRTY'`), `src/workspace/repo.ts`, `src/commands/mount.ts`, `src/commands/brain.ts`, `src/commands/upgrade.ts`, `docs/doctor-checks.md` or wherever error codes are listed (check with `grep -rn E_MOUNT_DIRTY docs README.md`)
- Test: `test/unit/workspace/repo.test.ts`, `test/unit/commands/mount.test.ts`, `test/unit/commands/upgrade.test.ts`

**Interfaces:**
- Produces: `export async function assertConfigClean(root: string, command: string): Promise<void>` in `src/workspace/repo.ts`. It throws `E_WORKSPACE_DIRTY` with the decision 3 message. `command` is the name shown in it, e.g. `mount`.

- [ ] **Step 1: Write the failing tests:**
  - `repo.test.ts` `"config edits are refused"`: an `initWorkspace` with a comment appended to `mesh.yaml`. Expected: `assertConfigClean(root, 'mount')` throws `E_WORKSPACE_DIRTY` with message `mesh.yaml has uncommitted changes, and mount commits it; commit or discard them first`. With `.gitignore` also edited, the message is `mesh.yaml and .gitignore have uncommitted changes, and mount commits them; commit or discard them first`.
  - `mount.test.ts` `"a mesh.yaml edit blocks mount before anything changes"`: as above, then `mount <url>`. Expected: `E_WORKSPACE_DIRTY`, no `brains/<id>/`, and `git log` is unchanged.
  - `mount.test.ts` `"a hand-edited AGENTS.md does not block"`: append a line to `AGENTS.md`, then mount. Expected: success.
  - Then one test each, through `run`: `unmount`, `brain new <id>`, `brain publish` and `upgrade` refuse with `E_WORKSPACE_DIRTY` on an edited `mesh.yaml`. `upgrade --dry-run` does not refuse.
- [ ] **Step 2: Run** these files. Expected: the new tests fail.
- [ ] **Step 3: Implement:**
  - `assertConfigClean` runs `git status --porcelain -z -- mesh.yaml .gitignore` and names the changed files in that order.
  - Call it right after `assertGitIdentity` in `mount`, `unmount`, `brain new`, `brain publish`, and in `upgrade` when not `dryRun`.
  - List `E_WORKSPACE_DIRTY` wherever the docs list error codes.
- [ ] **Step 4: Run** `npm run typecheck && npx vitest run test/unit/workspace test/unit/commands`. Expected: PASS.
- [ ] **Step 5: Commit** with `fix: commands that commit mesh.yaml or .gitignore refuse the user's own uncommitted edits`.

### Task 3: Mount lifecycle failures say what is left

Minors: chunk 9, items 3, 4 and 10.

**Files:**
- Modify: `src/mount/clone.ts`, `src/commands/mount.ts`, `src/commands/brain.ts`
- Test: `test/unit/commands/brain.test.ts`, `test/unit/commands/mount.test.ts`

**Interfaces:**
- Produces: `export async function removeOrSay(dir: string, rel: string, err: CliError): Promise<CliError>` in `src/mount/clone.ts`. It removes `dir` and returns `err` unchanged, or, when the removal fails, a `CliError` with the same code and exit code and decision 4's suffix. `rel` is `brains/<id>/`.

- [ ] **Step 1: Write the failing tests:**
  - `brain.test.ts` `"a failure after the push names the mount command"`: `brain new <bare url>`, where the render fails after the push (replace `AGENTS.md` with a directory first, as in chunk 13's mount rollback test). Expected: the error message ends with `; <url> already holds the brain: run brain-mesh mount <url> --mode contribute`, and the bare remote has the `Create brain <id>` commit.
  - `brain.test.ts` `"publish of a missing folder says so"`: an unpublished mount whose `brains/<id>/` was deleted. Expected: `E_GIT` with `brains/<id>/ is missing or not a git clone; run brain-mesh sync`. The same happens for a folder without `.git`.
  - `mount.test.ts` `"a failed cleanup keeps the first error"`: call `removeOrSay` with a path whose removal fails (on POSIX a read-only parent; on Windows a file held open with `open()`), using `it.skipIf` where the platform can't produce it. Expected: the code is the original one, and the message is the original plus `; brains/x/ could not be removed (`.
- [ ] **Step 2: Run** these files. Expected: FAIL.
- [ ] **Step 3: Implement:**
  - `cloneBrain`'s `fail` and the catch blocks of `mount` and `brain new` use `removeOrSay`. Non-`CliError` errors are wrapped as `E_INTERNAL` with their first line first, as today.
  - In `brain new`, set `pushed = true` after `pushToOrigin`. The catch appends the mount hint (test 1) when `pushed` is true.
  - In `brain publish`, check `exists(join(dir, '.git'))` before the `refs/heads/main` check.
- [ ] **Step 4: Run** `npx vitest run test/unit/commands test/unit/mount`. Expected: PASS.
- [ ] **Step 5: Commit** with `fix: brain new after a push, brain publish of a missing folder, and failed cleanups keep the first error`.

### Task 4: Personal commit keeps the index and counts pushed commits

Minors: chunk 13, item 6; chunk 6, item 5.

**Files:**
- Modify: `src/commands/commit.ts`, `src/contribute/pr.ts` (the `CommitData` literal), `skills/capture/SKILL.md` only if it reads `CommitData` fields (check)
- Test: `test/unit/commands/commit.test.ts`

**Interfaces:**
- Produces: `CommitData.pushedCommits: number` (decision 6), set to 0 by the direct and PR routes.

- [ ] **Step 1: Write the failing tests** with the file's `setup()` and a `pre-commit` hook that exits 1:
  - `"a failed commit keeps what the user staged"`: stage `brains/personal/notes/a.md` (new), leave `brains/personal/notes/b.md` unstaged. Expected: `E_GIT`, `git diff --cached --name-only` is exactly `brains/personal/notes/a.md`, and `b.md` is untracked.
  - `"a failed commit keeps a partly staged file as it was"`: a tracked note with two changed hunks, one staged with `git apply --cached` of a one-hunk patch. Expected: after the failure, `git diff --cached` byte-equals its value from before the command.
  - `"pushed commits are counted"`: one earlier unpushed commit (`git commit` by hand under `brains/personal/`), then `commit -m x` with a new change. Expected: `pushed: true`, `pushedCommits: 2`, and the text contains `(2 commits pushed)`. A plain single commit gives `pushedCommits: 1` and no count in the text.
- [ ] **Step 2: Run** `npx vitest run test/unit/commands/commit.test.ts`. Expected: these fail.
- [ ] **Step 3: Implement:**
  - Get the index path from `git rev-parse --git-path index`, resolved against `root` when relative. `copyFile` it to `<index>.brain-mesh` before `git add`. On a failed commit, copy it back. Delete the copy in a `finally`.
  - Before `pullPush`, count `rev-list --count @{u}..HEAD`, giving 0 when there is no upstream. `pushedCommits` is that count when `pushed`, else 0.
- [ ] **Step 4: Run** `npm run typecheck && npx vitest run test/unit/commands test/unit/contribute test/unit/skills`. Expected: PASS.
- [ ] **Step 5: Commit** with `fix: a failed personal commit restores the index; say how many commits were pushed`.

### Task 5: No empty commit in a PR of local commits

Minors: chunk 13, item 1.

**Files:**
- Modify: `src/contribute/pr.ts` (around the `--allow-empty` commit)
- Test: `test/unit/contribute/pr.test.ts`

- [ ] **Step 1: Write the failing test** `"local commits alone make no extra commit"`: a clean contribute clone with one local commit `Add a note`, then `commit <id> -m "Contribute"`. Expected: the pushed branch has exactly one commit on top of `origin/main` (`rev-list --count origin/main..<branch>` in the bare remote is 1), its subject is `Add a note`, and `data.commit` is that commit's sha.
- [ ] **Step 2: Run** `npx vitest run test/unit/contribute/pr.test.ts`. Expected: FAIL (count 2).
- [ ] **Step 3: Implement:** commit only when `git diff --cached --quiet` reports staged changes, without `--allow-empty`. The existing "already on origin" check above it stays. The PR title still comes from `--message`.
- [ ] **Step 4: Run** `npx vitest run test/unit/contribute test/unit/commands/commit-shared.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** with `fix: a pull request of local commits gets no extra empty commit`.

### Task 6: `links_to` edits that can't go wrong

Minors: chunk 4, items 2 and 8.

**Files:**
- Modify: `src/generate/links-to.ts`, `src/generate/plan.ts` (`linksToGenerator`)
- Test: `test/unit/generate/links-to.test.ts`, `test/unit/commands/doctor-fix.test.ts`

**Interfaces:**
- Produces: `export function linksToEdit(yamlText: string, ids: readonly string[]): { ok: true; text: string } | { ok: false }` in `src/generate/links-to.ts`. It wraps `withLinksTo` and checks the result by decision 7. `withLinksTo` stays as it is.

- [ ] **Step 1: Write the failing tests:**
  - `links-to.test.ts` `"a quoted key is reported, not duplicated"`: `'"links_to": [a]\nid: x\n'` with ids `['a', 'b']`. Expected: `{ ok: false }`.
  - `"a blank line inside the sequence is reported"`: `'links_to:\n  - a\n\n  - b\nid: x\n'` with `['c']`. Expected: `{ ok: false }`.
  - `"a document end marker is reported"`: `'id: x\n...\n'` with `['a']`. Expected: `{ ok: false }`.
  - `"plain edits pass"`: the existing `withLinksTo` cases give `{ ok: true, text }`, where `text` equals `withLinksTo`'s output.
  - `"personal is never in a shared brain's links_to"`: a shared brain note linking `../../personal/notes/x.md`. Expected: `linksToFor` leaves out `personal`. The personal brain linking to a shared brain still lists that brain.
  - `doctor-fix.test.ts` `"an unsafe links_to edit is reported and not written"`: a brain whose `brain.yaml` has the quoted key, plus a cross-brain link. Expected: after `doctor --fix`, `brain.yaml` byte-equals its value from before, and there is a `generated-block-invalid` finding on `brain.yaml` with the decision 7 message.
- [ ] **Step 2: Run** these files. Expected: the new tests fail.
- [ ] **Step 3: Implement:**
  - `linksToEdit` parses both texts with `yaml`'s `parseAllDocuments`. It returns `ok: false` when the result has more than one document, a parse error, a `links_to` other than `ids` (or a `links_to` at all when `ids` is empty), or a difference in any other top-level key (compare with `isDeepStrictEqual` after deleting `links_to` from both).
  - `linksToGenerator` emits the problem with `finding('generated-block-invalid', …)` instead of a planned file.
  - `linksToFor` skips `id === 'personal'` when `b.manifest?.type === 'shared'`.
- [ ] **Step 4: Run** `npx vitest run test/unit/generate test/unit/commands/doctor-fix.test.ts test/unit/doctor`. Expected: PASS, with the schema-1 baseline snapshots unchanged.
- [ ] **Step 5: Commit** with `fix: links_to edits are checked before writing; shared brains never list personal`.

### Task 7: Personal brain upgrade failures are undone

Minors: chunk 14, items 1 and 2.

**Files:**
- Modify: `src/brain/upgrade.ts`, `src/commands/brain.ts`, `src/commands/upgrade.ts`
- Test: `test/unit/commands/upgrade.test.ts`

**Interfaces:**
- Produces: `export async function undoBrainPaths(dir: string, paths: string[]): Promise<void>` in `src/brain/upgrade.ts`. This is `undoUpgrade` moved out of `src/commands/brain.ts`, unchanged, and `brain upgrade` imports it.

- [ ] **Step 1: Write the failing tests** with the file's `initWorkspace` and a bare upstream, on a personal brain at schema 1 and a pin bump:
  - `"a failed personal brain write is undone and the workspace upgrade is pushed"`: make the write fail by creating `brains/personal/types/README.md` as a directory, committed with a `.gitkeep` inside so the tree is clean. Expected: a `W_BRAIN_UPGRADE_SKIPPED` warning whose message contains `was not upgraded` and the reason, `pushed: true`, the upstream has the `Upgrade brain-mesh from` commit, `git status --porcelain -- brains/personal` is empty, and `brain.yaml` still says `schema: 1`. If the dry run already fails on this setup, pick another failure that only the real write hits (e.g. a read-only `brain.yaml` on POSIX, with `it.skipIf` on Windows), and record the choice as a ruling.
  - `"an uncommitted daily note does not block the schema move"`: an untracked `brains/personal/daily/2026-12-02.md`. Expected: `brainUpgrade: { from: 1, to: 2 }`, and the daily note is still untracked.
- [ ] **Step 2: Run** `npx vitest run test/unit/commands/upgrade.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** in `upgrade.ts`:
  - Add `':(exclude)brains/personal/daily'` to the dirty check.
  - Wrap the `upgradeBrainOnDisk(… write: true)` and its `commitPaths` in `try`. On failure, run `undoBrainPaths(join(root, 'brains', 'personal'), <brain-relative changed paths>)`, where the paths come from `brainChanges` and the catch ignores their errors. Then push the warning, set `data.brainUpgrade = null`, and fall through to `pullPush`.
- [ ] **Step 4: Run** `npm run typecheck && npx vitest run test/unit/commands test/unit/brain`. Expected: PASS.
- [ ] **Step 5: Commit** with `fix: upgrade undoes a failed personal brain upgrade and still pushes; daily notes don't block it`.

### Task 8: Render record format

Minors: chunk 5, item 4.

**Files:**
- Modify: `src/render/workspace.ts` (`readRecord`), its callers in `src/commands/upgrade.ts` and `src/commands/init.ts` if they need the command name
- Test: `test/unit/render/upgrade-mode.test.ts`

**Interfaces:**
- Produces: `readRecord(root: string, command: 'upgrade' | 'init' = 'upgrade'): Promise<RenderRecord | null>`. It throws `E_DOWNGRADE` per decision 10, and returns `null` as today for a missing or unreadable record.

- [ ] **Step 1: Write the failing tests:**
  - `"a newer record format is refused"`: write `{"version":2,"brain_mesh":"9.0.0","files":[]}` to `.mesh/render.json`. Expected: `readRecord(root)` rejects with `E_DOWNGRADE` and the message `.mesh/render.json has format 2, written by brain-mesh 9.0.0; run npx -y brain-mesh-ai-workspace@9.0.0 upgrade`.
  - `"a record without version is format 1"`: the same file without `version`. Expected: it reads as today.
  - `"render refuses a newer record"`: `renderWorkspace` on that workspace throws the same error, and no file under `.claude/` changed.
- [ ] **Step 2: Run** `npx vitest run test/unit/render/upgrade-mode.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement:** read `version`. It is 1 when it is missing; when it is a number greater than 1, throw. `renderWorkspace` passes `'init'` when it isn't in upgrade mode.
- [ ] **Step 4: Run** `npm run typecheck && npx vitest run test/unit/render test/unit/commands`. Expected: PASS.
- [ ] **Step 5: Commit** with `fix: a render record from a newer core is refused, not misread`.

### Task 9: Records and 0.2.1 (stop for Ramon)

**Files:**
- Modify: `docs/plan/v0-breakdown.md`, `docs/plan/v1-breakdown.md`, `README.md` (only if it lists error codes), `package.json`, `package-lock.json`

- [ ] **Step 1: Update the breakdowns:**
  - Tick every minor fixed in Tasks 1–8 as `[x] … (Fixed in chunk 15.)`: chunk 4 items 2 and 8; chunk 5 item 4; chunk 6 item 5; chunk 9 items 1, 3, 4, 8 and 10; chunk 13 items 1 and 6; chunk 14 upgrade items 1 and 2.
  - Add the line `Chunk 15 status: done` under the v1 chunk table, listing what was fixed and pointing to what stays open.
- [ ] **Step 2:** set the version to 0.2.1 and run `npm run build && node dist/cli.js version`. Expected: `brain-mesh 0.2.1`. Commit with `chore: 0.2.1`.
- [ ] **Step 3: Stop for Ramon.** He runs `npm publish`, then `npm view brain-mesh-ai-workspace dist-tags`, where `latest` should be `0.2.1`. He also runs U1 (upgrade from 0.2.0) on the dogfood workspace and adds it to the run log.
- [ ] **Step 4:** commit with `docs: chunk 15 records` if Step 3 changed anything. Then the final review, then merge on Ramon's word.
