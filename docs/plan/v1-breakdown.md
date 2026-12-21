# v1 breakdown

How v1 of [the spec](../spec.md) (section 11, "v1: company rollout") gets built. It follows the [v0 breakdown](v0-breakdown.md): each numbered chunk becomes one implementation plan, written once its predecessors are done.

## Approach

- **Clean up before building.** Each feature chunk starts only when the open minors that can lose user work or produce wrong commits are fixed.
- **Open minors from v0 stay in the v0 breakdown.** They are listed under "Deferred minors from chunk N" there, and ticked there when a v1 chunk fixes them. Minors from chunk 14 on are listed here.

## Chunks

| # | Chunk | Done when |
| --- | --- | --- |
| 14 | **Note types.** `types/`, schema 2, `brain upgrade <id>`, the define-type skill, type checks in `doctor`, the personal brain's schema move in `upgrade` (spec 5.9). | Done: 0.2.0, with P, M, S, T, U and C passing on 0.2.0-alpha.1 ([run log](../scenarios.md#run-log)). |
| 15 | **Hardening.** The open minors that can lose user work or produce wrong commits: unmount's unsaved-work check, workspace config files in command commits, mount lifecycle failures, personal commit staging, empty PR commits, `links_to` edits, personal brain upgrade failures, the render record format. | The listed minors are fixed test-first and 0.2.1 is on `latest`. See the [chunk 15 plan](../superpowers/plans/2026-12-02-chunk-15-hardening.md). |
| 16 | **Registry.** `register`, `registry list`, `mount <id>`, the `registry:` field in `mesh.yaml`, the registry repo's CI check (spec 8, "Registry (v1)"). | A brain is registered by PR, the PR merges by CI, and a second workspace mounts it by id. |
| 17 | **`links_to` mount offer.** On `mount`, offer to mount the `links_to` brains read-only (spec 6.3). | Mounting a brain that links to an unmounted one offers it, and accepting mounts it as `read`. |
| 18 | **CI checks for shared brains.** Thin workflow files that run `doctor` and the deterministic people-policy check on PRs (spec 9.4, "CI checks"). | A shared brain's PR with a `doctor` error fails its check. |
| 19 | **Copilot parity** (postponed, not part of v1). Copilot runs the full scenario checklist, not only the smoke test (spec 9.2). | Copilot passes the scenario checklist. |

Chunk 15 status: done. Fixed unmount's unsaved-work check, `E_WORKSPACE_DIRTY` for `mesh.yaml` and `.gitignore` edits outside the managed block, the lifecycle failure messages, the personal commit index and `pushedCommits`, the empty PR commit, checked `links_to` edits, undone personal brain upgrade failures, and refused newer render records. 0.2.1 is on `latest`; the remaining minors stay listed in both breakdowns.

Chunk 16 status: done. `registry new`, `registry use`, `registry list`, `registry check`, `register`, `mount <id>` and `init --registry` work, the ask skill offers registered brains, and the registry repo's workflow merges plain additions. Folded in four minors: `Owner`, `githubRepoOf`, the unreachable-URL test and `skills.test.ts`. R1–R4 and the rest of the automated scenarios passed on 0.3.0-alpha.8 ([run log](../scenarios.md#run-log)), together with the chunk 14 minors that release fixed; 0.3.0 is the release.

Chunk 17 status: done. `mount` reports unmounted `links_to` brains through the registry and the workspace instructions offer them. R5 passed on 0.4.0-alpha.1 and 0.5.0 ([run log](../scenarios.md#run-log)); 0.5.0 is the release.

Chunk 18 status: released in 0.5.0, CI1 not run yet. `doctor --ci` checks a brain repo without a workspace, shared brains on schema 2 and up get `.github/workflows/brain-mesh.yml` from `brain new`, `brain upgrade` and `doctor --fix` (finding `ci-workflow-outdated`), and the workflow runs `doctor --ci` on pull requests. Folded in six chunk 14 minors and the chunk 3 and 4 minors listed in the v0 breakdown. Every automated scenario passes on 0.5.1: the full run on 0.5.0, with S4 fixed and rerun on 0.5.1 ([run log](../scenarios.md#run-log)). CI1 is a by-hand check that can run now that `latest` (0.5.1) has `doctor --ci`; it was set aside on 2026-12-21, so the chunk's done-when is not yet confirmed. A failure is fixed in the next version.

Chunk 19 status: postponed on 2026-12-21 and moved to the spec's Later list. A Copilot pass of the agent scenarios takes 30–50 requests with retries, and Copilot Free allows 50 a month with no extras, so there is no room to rerun after a fix. Copilot stays at the smoke test (C1–C3). Pick it up with a paid Copilot plan, ideally with the runner driving Copilot too.

Hardening 2: done. Fixed the minors that could change a user's text, record the wrong state, or commit where nothing gets published ([plan](../superpowers/plans/2026-12-15-hardening-2.md)); released with chunks 17 and 18 in 0.5.0.

v1 is done when a second team mounts the first team's brain and links into it (spec 11). Copilot parity (chunk 19) is postponed.

## Dependencies

```
14 → 15 → 16 → 17
          15 → 18
          15 → 19
```

## Deferred minors from chunk 14

From the chunk 14 task reviews and final review. None blocks chunk 15; the ones chunk 15 fixes are ticked there.

Upgrade:

- [x] `upgrade` leaves an unpushed workspace commit and a half-written personal brain when the personal brain's write or commit fails. (Fixed in chunk 15.)
- [x] `daily/` counts in the personal brain's dirty check, so an uncommitted journal entry skips the schema move (`W_BRAIN_UPGRADE_SKIPPED`), although no generated file lists daily notes. (Fixed in chunk 15.)
- [x] The pin is bumped before a personal brain skip is decided, so the skip is reported after the workspace commit. (Fixed in hardening 2: decided before anything is written, and in a dry run.)
- [x] A re-run of `brain upgrade` while its PR is still open fails with a confusing message (it is undone safely). (Fixed: it opened a second PR; it now names the open one, `data.pending`.)
- [x] An error after a successful `brain upgrade` commit doesn't mention the commit; a `brainChanges` failure during the undo is swallowed. (Fixed: `undoFailedUpgrade` says undone, kept as a commit, not undone, or not checked.)
- [x] Rewritten type files go through `doc.toString()`, which normalises a BOM and CRLF. (Fixed in hardening 2: dropped fields are cut from the text.)
- [ ] A whole-type name that a future schema adds as a built-in is not handled as a collision.
- [ ] Porcelain `-z` parsing in the dirty check reads a rename as one path.

Type definitions and doctor:

- [x] An unreadable `types/x.yaml` also gives a spurious orphan-template warning for `types/x.md`. (Fixed in chunk 18.)
- [x] A brain without a readable `brain.yaml` that has `types/` also gets `types-schema-too-old`. (Fixed in chunk 18.)
- [x] A field named `kind` in a definition gets a misleading "unknown kind" message. (Fixed in chunk 18.)
- [ ] Passing both `types/sub` and `types/sub/x.yaml` can report the same cause twice.
- [x] `doctor` doesn't flag a stray `brain-mesh:types` block in a schema-1 brain's `AGENTS.md` (only after a hand downgrade). (Fixed in chunk 18.)
- [x] Small code duplication: `FieldSpec` construction in `resolve.ts`; the type lookup in the links and frontmatter checks; a cast in `links.ts`. (Fixed in chunk 18.)
- [x] Literal BOM characters in `src/types/definition.ts` and `src/types/upgrade.ts` (as in the chunk 3 minor). (Hardening 2 removed the one in `upgrade.ts`; chunk 18 removed the rest.)

Generated text and skills:

- [ ] The types block says "needs owner" more strongly than the schema does, and appends a period after `:` or `)`.
- [x] `define-type` step 4 says "its steps 3 to 7 commit them"; only the contribute skill's last step commits. (Fixed.)
- [x] `skills.test.ts` hardcodes the subcommand words (`new|publish|upgrade`); derive them from `defaultCommands`. (Fixed in chunk 16.)

Tests:

- [x] No CLI test for `E_TYPE_COLLISION` (through `brain upgrade` or `upgrade`). (Fixed, with a mocked schema-2 table.)
- [ ] No test for a required base field other than `owner`, a missing personal `brain.yaml` in `upgrade`, or the forward guards in `definition.ts`.
- [x] The search timing test (1000 ms bound outside CI) fails now and then under a full local run. (Fixed: best of three runs.)

## Deferred minors from chunk 17

From the chunk 17 task reviews and final review. None blocks chunk 18 or 19.

Mount and the offer:

- [x] In a damaged workspace (`AGENTS.md` or `.gitignore` missing), a config file the render creates survives a failed-commit rollback as an untracked file. (Fixed in hardening 2.)
- [ ] `offerText` joins several commands as "Mount with: brain-mesh mount a / brain-mesh mount b"; and its branch for a registered entry without a description is dead code (`RegistryEntry.description` is required).
- [ ] The README `mount` row doesn't say that a failed commit leaves nothing mounted.

Tests:

- [ ] The first offer test unmounts and mounts again to get the text output, so it depends on `unmount`.
- [ ] No test with two `links_to`-only conflict hunks in one `brain.yaml`, or one next to an unrelated hunk.

Scenario R5:

- [ ] Turn 1's first grader line bundles four claims (links to it, names it, gives the description, asks read-only); a failure is hard to diagnose.
- [ ] `mountedRead` doesn't check the mounted URL, and it and `meshMount` duplicate R4's code.

## Deferred minors from hardening 2

From the hardening 2 final review. None blocks chunk 18 or 19.

- [x] An `--accept`ed `app.json` written by a failed `upgrade` isn't committed by the re-run (the merge differs from the seed). (Fixed.)
- [x] `brain upgrade --dry-run` on an unpublished brain off `main` reports success; the real run writes, is refused by the direct route and is undone. Check the branch before the write. (Fixed.)
- [ ] `dropFields` on a field with an anchor that another field aliases leaves a dangling alias.
- [ ] `dropFields` can leave a blank line: after a block scalar with trailing blank lines, or where an emptied `fields:` map was.
- [ ] Override detection builds binary-file diffs from UTF-8 text: a change only in invalid bytes is missed, and a reported one shows a header-only diff.
- [ ] `upgrade` takes `from` from `HEAD`'s `brain_mesh` text; a hand-broken pin there gives `E_INTERNAL` instead of `E_MESH_INVALID`.
- [ ] `commit` on an unpublished brain off `main` with nothing to commit now refuses instead of reporting nothing to commit.
