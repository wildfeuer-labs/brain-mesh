# v2 breakdown

How v2 of [the spec](../spec.md) (section 11, "v2: typed relations") gets built. It follows the [v1 breakdown](v1-breakdown.md): each numbered chunk becomes one implementation plan in [docs/superpowers/plans/](../superpowers/plans/), written once its predecessors are done. The design is spec 5.10 with ADRs [0005](../adr/0005-typed-relations-are-link-fields.md) and [0006](../adr/0006-no-frontmatter-extraction-cache.md); the reasoning is in the [proposal](../proposals/typed-relations.md).

## Approach

- **Schema first.** Everything else reads relations through the type system, so the schema 3 tables, the `links` kind and the brain upgrade land before any command uses them.
- **One relation graph.** Chunk 21 builds the graph of a workspace (outgoing edges, backlinks) once; the doctor checks, `related`, `search` and the MOC lists all read it. No chunk computes backlinks its own way.
- **No cache** (ADR 0006). Every command builds the graph from the files it loads.
- **Schema 1 and 2 output stays byte-identical** (ADR 0001). Every chunk that touches generated content keeps the baseline tests green.
- **Open minors from v1** stay in the [v1 breakdown](v1-breakdown.md); a v2 chunk that fixes one ticks it there.

## Chunks

| # | Chunk | Done when |
| --- | --- | --- |
| 20 | **Schema 3 and the `links` kind.** `links` in type definitions and checks, the four core relations on note, decision, howto and custom types, relation fields in the `AGENTS.md` rules and types block, relation targets in `links_to`, the schema 2 → 3 brain upgrade with the `link` → `links` rule, new brains on schema 3 (spec 5.9, 5.10 *Core relations*, *Brain relations*, *Rules* first two bullets). | A shared brain upgraded by `brain upgrade` to schema 3 has its relations checked by `doctor`, and schema 1 and 2 brains generate the same files as on 0.5.1. See the [chunk 20 plan](../superpowers/plans/2026-12-21-chunk-20-schema-3-links.md). |
| 21 | **Relation graph and doctor checks.** `relationGraph(ws)` with edges and backlinks; findings for a self relation, a `supersedes` or `part_of` cycle, a note superseded twice; `--fix` repairs a broken relation or `link` target by its file stem (spec 5.10 *Rules*, 8 doctor bullet). | Each new finding is reported on a fixture, and `doctor --fix` repairs a moved target and leaves an ambiguous one as an error. See the [chunk 21 plan](../superpowers/plans/2026-12-23-chunk-21-relation-graph.md). |
| 22 | **`related` command.** Outgoing relations, backlinks and body links, `--rel`, `--depth` up to 3, `--brain`, unmounted targets (spec 8 `related` row). | `related` returns a `supersedes` chain across two brains with the right `unmounted` entries, in deterministic order. See the [chunk 22 plan](../superpowers/plans/2026-12-23-chunk-22-related-command.md). |
| 23 | **Superseded notes in `search` and MOCs.** `superseded_by` on search hits and the ranking rule; the `— superseded` marker in generated MOC lists of schema 3 brains (spec 5.4, 8 `search` row). | A superseded note ranks after its successor and is marked in its area README, and schema 1 and 2 MOCs are unchanged. See the [chunk 23 plan](../superpowers/plans/2026-12-23-chunk-23-superseded-notes.md). |
| 24 | **Skills, agents, scenarios.** The ask skill's Follow step; ingest and contribute propose relations; define-type offers the core relations; the consistency reviewer checks relations; new scenarios for a current-state ask and an ingest that proposes `supersedes`; README *Commands* and *Why brain-mesh* (spec 7.3–7.5). | The new scenarios pass on a release candidate, and an ask about current state answers from the newest decision of a `supersedes` chain in a real brain (the v2 done-when of spec 11). See the [chunk 24 plan](../superpowers/plans/2026-12-24-chunk-24-relations-in-skills.md). |

Chunk 20 status: merged (PRs #37 and #38), in 0.6.0-alpha.1 on `next`.

Schema 3 landed: the `links` kind, the four core relations, relation text in generated `AGENTS.md`, relation targets in `links_to`, the schema 2 → 3 brain upgrade, and new brains on schema 3. Bench on 5000 notes (median of 3): node startup 325 ms, `search` 883 ms, `doctor` 2202 ms. The live check by Ramon on a copy of a real schema 2 brain is still open. A first live run opened the PR correctly, and its CI failed with `schema-unsupported`, because the brain's workflow installs `latest` (0.5.1, schema 2 at most). So `brain upgrade` now warns with `W_CORE_NOT_LATEST`, and [releasing.md](../releasing.md#promoting-an-alpha-to-latest) requires the schema 3 release on `latest` before shared brains are upgraded.

Chunk 21 status: merged (PR #41), in 0.6.0-alpha.1 on `next`.

It adds the relation graph of a workspace, the doctor findings `relation-self`, `relation-cycle` and `superseded-twice`, and `doctor --fix` for a relation or `link` field whose target moved. Bench on 5000 notes (median of 3, commit e9e0171): node startup 204 ms, `search` 794 ms, `doctor` 2098 ms (chunk 20: 325, 883, 2202).

One residual of the repair is accepted. A cross-brain path that lost its depth, to a file at the root of a brain the workspace doesn't know (not mounted and not on disk), can still be repaired to a local note of that name. From a misplaced nested note it resolves to `areas/brain-y/a.md` (also `areas/brain-y/daily/a.md`). When an area has the unknown brain's name, the note need not be nested or misplaced: `brain-y/a.md` is enough. Refusing it would block repairs after an area is renamed or removed.

Chunk 22 status: merged (PR #44), in 0.6.0-alpha.1 on `next`.

It adds `brain-mesh related`: a note's relations, backlinks and body links, up to three hops, with `--rel`, `--depth` and `--brain`. `more` names the notes where the walk stopped at `--depth`, and the warnings `W_RELATIONS_UNREAD`, `W_MESH_INVALID` and `W_BRAIN_MISSING` say when the answer may be incomplete. Body links become edges of the relation graph, without those in generated lists. `templates/workspace/AGENTS.md` names the command, so existing workspaces get that line with `upgrade`. Bench on 5000 notes (median of 3, commit 3f8b229): node startup 207 ms, `search` 810 ms, `doctor` 2155 ms, `related` 2145 ms, `related --rel supersedes` 779 ms. The bench notes have no links or relations, so the numbers measure reading the notes, not the walk.

Chunk 23 status: merged (PR #46), in 0.6.0-alpha.1 on `next`.

It adds `superseded_by` to every `search` hit, ranks superseded notes after current ones in the same match tier, and marks them with `— superseded` in the generated MOC lists of schema 3 brains. Only a successor in the same brain sets the marker; `search` counts all loaded brains, also with `--brain`. `search` now gives `W_RELATIONS_UNREAD` (for `supersedes`, when there is a hit), `W_MESH_INVALID` and `W_BRAIN_MISSING` (with `--brain` and a hit also for the other mounts). One `doctor --fix` now heals a merge conflict in `links_to` completely: before, `links_to` lost brains linked only through a relation, and `AGENTS.md` lost the custom types, also on schema 2. Bench on 5000 notes (median of 3, commit c823847): node startup 191 ms, `search` 789 ms, `doctor` 2055 ms, `related` 2007 ms, `related --rel supersedes` 726 ms. Compared with `main` (630b0c8), with both builds run from the same temporary folder, because the folder changes the node startup time by about 150 ms: `search` 902 ms on `main` and 957 ms here, `doctor` 2226 ms and 2232 ms. With `schema: 3` and a `supersedes` on every tenth note (500 superseded hits): `search` 936 ms and 956 ms, `doctor` 2274 ms and 2256 ms.

Chunk 24 status: merged (PR #48), in 0.6.0-alpha.1 on `next`.

The ask skill follows `supersedes` to the newest note and backlinks for questions about impact; ingest and contribute propose relations with a reason; define-type offers the core relations first; the consistency reviewer reports `RELATION …` for a relation the notes don't support and leaves replaced notes out of its comparisons. New scenarios P7 (ask), P8 (ingest) and P9 (review). T3 and U1 expected schema 2 and are fixed; U1's steps were run from 0.5.1 to this branch's build. Every automated scenario passes on 0.6.0-alpha.1 (run log, 2026-12-24), the first time an agent ran the new skill text. Still open: a release on `latest`, and the done-when below.

v2 is done when an ask about current state answers from the newest decision of a `supersedes` chain in a real brain (spec 11).

## Dependencies

```
20 → 21 → 22 → 24
     21 → 23 → 24
```

22 and 23 can be built in parallel once 21 is merged.

## Deferred minors from chunk 20

- [x] `SCHEMA_3` sets note/decision/howto `fields` to the relations only; spread the schema-1 fields too, so a later built-in field isn't lost. (Fixed in the chunk 20 final review.)
- [x] `schema >= 3` is repeated in `resolve.ts`, `agents-md.ts` and `links-to.ts`; a named helper would make the gate easy to find. (Fixed in chunk 21: `hasRelations`.)
- [ ] The "schema 1 and 2 built-ins are unchanged" test checks identity, not deep equality with a frozen copy.
- [ ] No test pins that a person extension's own `supersedes` is listed in the types-block skeleton on schema 3.
- [x] The Review Focus 4 test filters findings by the note's path; asserting no error findings for the brain would be stronger. (Fixed in the chunk 20 final review.)
- [ ] The 2 → 3 upgrade drops a brain's `required: true` on a `link` relation instead of keeping it as `supersedes: { required: true }`.

## Deferred minors from chunk 21

- [ ] `src/brain/stems.ts` imports `placeOf` from `doctor/layout`; move it to a neutral module if it gets more users.
- [x] `graph.test.ts` doesn't pin self edges. An edge end may be a folder or a file that isn't markdown, so a reader of the graph must not assume a note. (Fixed in chunk 22: `graph.test.ts` pins self edges, and `related.test.ts` that folders and other files are left out.)
- [ ] The compare one-liner is repeated in `cycles.ts` and `graph.ts`.
- [ ] No test that `supersedes` and `part_of` are walked separately.
- [ ] The symlink test of `fixLinks` runs only in CI on Linux.
- [ ] No test isolates that the repair comes before the generated files.
- [x] **Do this one first.** Note writes are not atomic: a note is written in place, not through a temp file and a rename. Fix it for both writers, `doctor --fix` (`src/doctor/fix.ts`) and `brain upgrade` (`src/brain/upgrade.ts`).
- [ ] Repair planning is quadratic for a note with hundreds of broken targets (1,000 targets: 10 s per plan), and it scans all files for each broken link.
- [ ] `doctor --ci` knows no other brains, so it can call a target fixable that `doctor --fix` in the workspace refuses.
- [ ] A contributed copy at another folder depth isn't recognised by the check for copied notes (another brain has a file at the same path); only the step in the contribute skill covers it.

## Deferred minors from chunk 22

- [ ] A quoted opening marker (`<!-- brain-mesh:… -->` in prose or a code example) before a real generated block hides the links between them from `related`, as it already hides that text from `search`. `src/generate/blocks.ts` treats fenced markers as examples; the two could share one rule.
- [ ] An image written as a reference (`![x][r]`) counts as a link through its definition.
- [ ] `search` and `related` both put together a note's head from `splitFrontmatter`, `withoutGenerated` and `noteHead`; one helper would keep their titles the same.
- [ ] With an unknown `--brain` id and a missing note, `related` reports the note, not the id.
- [ ] A path that reaches the workspace through a linked folder is accepted in the wrong case instead of giving `did you mean`.
- [x] `search` gives no warning when `mesh.yaml` is invalid or a mount isn't cloned; `related` does. (Fixed in chunk 23: both use `workspaceGaps`.)
- [ ] A custom `link` field lost through a broken `types/*.yaml` is silent in `related` without `--rel`.
- [ ] For a relation on a type that has none (`map`, `person`, an area README) or in a `daily/` note, `W_RELATIONS_UNREAD` points to `doctor`, which has no finding for it.
- [ ] Frontmatter that `doctor` rejects as a whole loses its relations without a warning in `related` when it starts with a blank line, or when the relation's key is quoted in YAML that can't be parsed. Since chunk 23 `search` depends on this too, for `supersedes`.

## Deferred minors from chunk 23

- [ ] A `links_to` conflict together with a moved relation target needs two `doctor --fix` runs, because `planLinkRepairs` in `src/relations/repair.ts` skips a brain without a manifest. The first run still reports the link.
