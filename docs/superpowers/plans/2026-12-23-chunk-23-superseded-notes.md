# Chunk 23: Superseded notes in `search` and MOCs — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A note that a newer note replaces is recognisable where people and agents look first: `search` ranks it after current notes and names its successor, and generated MOC lists mark it.

**Architecture:**
- **One source for "superseded by".** `supersededBy(ws)` turns the relation graph into a map from a note to the notes that supersede it. The `superseded-twice` check, `search` and the MOC generator all use it.
- **`search` looks across brains, MOC lists don't.** A generated file must come out the same in every workspace and in the brain's own CI, where no other brain exists. So the marker comes only from notes of the same brain.
- **`search` says when it can't tell.** It gives the same warnings as `related` when relations couldn't be read or brains are missing.

**Tech Stack:** TypeScript ESM, Node ≥22.12, commander, yaml, Vitest.

**Spec:** `docs/spec.md` §5.4 (last paragraph before *Generated content*), §5.10 (*Reading*), §8 (`search` row). ADRs 0001 and 0006. Breakdown: [v2 chunk 23](../../plan/v2-breakdown.md).

## Global Constraints

- Spec 5.4: "From schema 3, a note that another note supersedes (5.10) is marked at the end of its line: `- [Runner cache on local disk](../areas/ci/runner-cache-local-disk.md) — Old caching approach — superseded`."
- Spec 5.10: "`search` reports `superseded_by` for each hit and ranks superseded notes after current ones in the same match tier".
- ADR 0001: generator output is "deterministic and sorted, and depend[s] only on the brain's `schema` version, never on the core version". Schema 1 and 2 MOCs stay byte-identical: the baselines in `test/unit/doctor/__snapshots__/` and `test/unit/render/__snapshots__/` don't change.
- The marker changes the output of schema 3, which is allowed only because no released core supports schema 3 yet. This chunk must be in the release that brings schema 3.
- ADR 0006: no cache, and `search` on 5,000 notes stays under 2 s.
- `doctor` findings keep their codes, messages and order.
- Output is sorted by plain string comparison (`<`), never by locale.
- Write files with the editor tool (bash heredocs mangle backslashes), keep LF endings, and never run `npx prettier`.

## Decisions

1. **What counts:** a `supersedes` relation from a note of a brain on schema 3 or later to an existing target. Self relations don't count, nor do relations the graph leaves out (broken targets, and notes in `inbox/`, `types/` and dot folders). These are the rules of the `superseded-twice` check.
2. **In a cycle, every note counts as superseded.** `doctor` reports the cycle as an error. Neither `search` nor the MOCs try to pick a winner.
3. **`superseded_by`** is on every search hit, after `summary`: the workspace-relative paths of the notes that supersede it directly, sorted, and `[]` when it is current. It names the next note only; `related --rel supersedes` finds the end of the chain.
4. **All loaded brains count for `superseded_by`, also with `--brain`.** The option limits where `search` looks for hits. Leaving out a successor in another brain would present an old note as current.
5. **Ranking:** within a match tier, current notes come before superseded ones; after that the order is as before (hits, brain, path). A superseded note that matches in title or summary still ranks before a current one that matches only in its text, as the spec says "in the same match tier".
6. **Text output:** the line of a superseded hit ends with `  (superseded by <path>)`, several paths separated by `, `. Lines of current notes stay as they are.
7. **Warnings of `search`:**
   - `W_MESH_INVALID` when `mesh.yaml` is invalid, and `W_BRAIN_MISSING` without `--brain` for each mount that isn't cloned, as in `related`.
   - `W_RELATIONS_UNREAD` for `supersedes` only, over all loaded brains, and only when there is a hit: without one, `search` says nothing about what is current.
   - `E_UNKNOWN_BRAIN` gets the `mesh.yaml` hint that `related` gives.
   This closes a deferred point of chunk 22. A healthy workspace gets no new warning.
   Changed during implementation: when there is a hit, `search` also warns about uncloned mounts outside `--brain`, and about a type's own `supersedes` link field below schema 3.
8. **The MOC marker** is ` — superseded` at the end of the line, after the summary or, without one, after the link. It applies to every generated list (area READMEs, `notes/README.md`, maps, projects, `index.md`). The order of the lines doesn't change.
9. **Only a successor in the same brain sets the marker** (Architecture, second point). For one in another brain, `search` and `related` show it. The spec says so from this chunk on.
10. **The generator uses the manifest it is given,** not `b.manifest`, which is null while `brain.yaml` has a merge conflict in `links_to`. Otherwise `doctor --fix` would drop every marker while it heals the conflict. Changed during implementation: `planGenerated` gives every generator a model with the recovered manifest, so `links_to` and `AGENTS.md` heal in the same run.

## Review Focus

1. **The old note matches the query and its successor doesn't.** The hit still names the successor. Tested in Task 2.
2. **The successor is in another brain.** `search` shows it, the MOC stays unmarked, and `doctor` in the workspace and `doctor --ci` in the brain agree. Tested in Tasks 2 and 3.
3. **Two notes supersede each other.** Both are marked, and nothing loops. Tested in Tasks 1 and 3.
4. **A `supersedes` that can't be read** (unquoted `[[old]]`, moved target) gives a warning in `search`, not a silent "current". Tested in Task 2.
5. **A merge conflict in `links_to`, or a README with CRLF endings,** keeps the markers, and a second `doctor --fix` changes nothing. Tested in Task 3.

---

### Task 1: One source for "superseded by"

**Files:**
- Create: `src/relations/superseded.ts`
- Modify: `src/doctor/checks/relations.ts`
- Test: `test/unit/relations/superseded.test.ts` (new)

**Interfaces:**
- Consumes: `relationGraph(ws)` and `compare` from `src/relations/graph.ts`, `hasRelations` from `src/types/builtin.ts`.
- Produces: `supersededBy(ws: WorkspaceModel, graph?: RelationGraph): ReadonlyMap<string, readonly string[]>`. Keys and values are workspace-relative paths, values are sorted, and a note that isn't superseded has no key. `graph` saves building it twice.

- [ ] **Step 1: Write the failing tests**, with `schemaWorkspace` and `decision` from `test/helpers/workspace.ts`:
  - `a note and its successors, sorted`: `b.md` and `a.md` supersede `old.md`, which gives `[a, b]`.
  - `across brains`: the successor is in another brain on schema 3.
  - `only from brains on schema 3`: a schema 2 brain with a `link` field named `supersedes` gives nothing.
  - `self, broken and unmounted targets and notes in inbox/ don't count`.
  - `a cycle marks every note in it` (Review Focus 3).
- [ ] **Step 2: Run** `npx vitest run test/unit/relations/superseded.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** Decisions 1 and 2, and use the function in `relationChecks` instead of its own loop. The check passes the graph it already has.
- [ ] **Step 4: Run** `npx vitest run test/unit/relations test/unit/doctor test/unit/commands/doctor.test.ts` and `npm run typecheck`. Expected: PASS, with no change to an existing test.
- [ ] **Step 5: Commit:** `feat(relations): one source for superseded notes`

### Task 2: `search`

**Files:**
- Create: `src/relations/gaps.ts`
- Modify: `src/search/search.ts`, `src/commands/search.ts`, `src/relations/related.ts`, `src/commands/related.ts`
- Test: `test/unit/search/search.test.ts`, `test/unit/commands/search.test.ts`

**Interfaces:**
- Consumes: `supersededBy` (Task 1); `unreadRelations(ws, brains, rel)` from `src/relations/unread.ts`.
- Produces:
  - `SearchHit.superseded_by: string[]`
  - from `src/relations/gaps.ts`: `workspaceGaps(ws: WorkspaceModel, ids?: readonly string[]): Warning[]` (the `W_BRAIN_MISSING` and `W_MESH_INVALID` part of `gaps` in `related.ts`, moved) and `withMeshHint` (moved from `commands/related.ts`). `related` uses both and behaves as before.

- [ ] **Step 1: Write the failing tests.**
  - `search.test.ts`:
    - `a superseded note ranks after its successor` (the chunk's done-when): `old.md` has more occurrences of the word than `new.md`, both match in the summary, and `new.md` comes first. `superseded_by` is `[]` and `[<path of new.md>]`.
    - `it ranks after every current note of its tier, and before the next tier`.
    - `the successor doesn't match the query` (Review Focus 1).
    - `the successor is in a brain outside --brain` (Review Focus 2).
    - `--limit cuts superseded notes first`: with two hits in one tier and `limit: 1`, the current one stays and `total` is 2.
    - `a supersedes that can't be read` (Review Focus 4): an unquoted `[[old]]` and a missing target each give `W_RELATIONS_UNREAD`; a broken `depends_on` doesn't; a query without hits doesn't.
    - `an invalid mesh.yaml and a mount that isn't cloned give warnings`; with `--brain`, only the requested mount does.
    - `a healthy workspace has no warnings`.
  - `commands/search.test.ts`: the text line of Decision 6 for one and for two successors; `superseded_by` in the JSON envelope; `E_UNKNOWN_BRAIN` with the hint.
- [ ] **Step 2: Run** `npx vitest run test/unit/search test/unit/commands/search.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** Decisions 3–7. The workspace is still loaded with `parseLinks: false`: body links aren't needed.
- [ ] **Step 4: Run** `npx vitest run` and `npm run typecheck`. Expected: PASS, including the 2,000-note timing test and every `related` test unchanged.
- [ ] **Step 5: Commit:** `feat(search): superseded_by, and superseded notes after current ones`

### Task 3: The marker in MOC lists

**Files:**
- Modify: `src/generate/moc.ts`
- Test: `test/unit/generate/moc.test.ts`, `test/unit/commands/doctor.test.ts`

**Interfaces:**
- Consumes: `supersededBy` (Task 1), `hasRelations`.
- Produces: `mocEntry(fromDir: string, target: string, title: string, summary: unknown, superseded?: boolean): string`

- [ ] **Step 1: Write the failing tests.**
  - `mocEntry`: with a summary it ends in ` — superseded`, exactly as in the spec's example; without a summary it is `- [T](x.md) — superseded`; `false` and no argument give today's line.
  - `mocGenerator`:
    - `a superseded note is marked in every list it is in`: its area README and a map, and a note in `notes/` in `notes/README.md`. The order of the lines is unchanged.
    - `schema 1 and 2 are unchanged`: the same notes on schema 2, with `supersedes` as a `link` field, give no marker.
    - `a successor in another brain sets no marker` (Review Focus 2).
    - `a cycle marks both` (Review Focus 3).
    - `removing the relation removes the marker`.
    - `a conflict in links_to and a CRLF README keep the markers` (Review Focus 5): after one `doctor --fix`, a second one has nothing to fix.
  - `doctor.test.ts`: in a schema 3 brain with a note superseded from the same brain and one superseded from another brain, `doctor --fix` in the workspace and then `doctor --ci` in the brain folder: no `moc-outdated`.
- [ ] **Step 2: Run** `npx vitest run test/unit/generate/moc.test.ts test/unit/commands/doctor.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** Decisions 8–10: `supersededBy` on a model that holds only this brain, with the given manifest. Skip it below schema 3.
- [ ] **Step 4: Run** `npx vitest run` and `npm run typecheck`. Expected: PASS, with no snapshot changed.
- [ ] **Step 5: Commit:** `feat(generate): mark superseded notes in MOC lists`

### Task 4: Docs, measurement and live check

**Files:**
- Modify: `README.md`, `docs/spec.md`, `docs/plan/v2-breakdown.md`

- [ ] **Step 1: README.** The `search` row: `superseded_by`, superseded notes after current ones in the same tier, the successor may be in a brain outside `--brain`, and the warnings. The `doctor` row needs a change only if it describes the MOC lines. *Why brain-mesh* waits for chunk 24.
- [ ] **Step 2: Spec.** §5.4: "Only a note of the same brain sets this marker, because the list must come out the same in the brain's own CI." §5.10 *Reading*: `search` counts all loaded brains and gives the warnings of `related`. §8: the `search` row.
- [ ] **Step 3: Measure.** `npm run build`, then `node scripts/bench-search.mjs 5000 3`, on this branch and on `main` on the same day. `search` stays under 2 s and `doctor` doesn't change noticeably (chunk 22: 810 ms and 2155 ms). The bench brain is on schema 1, so also time both commands once with `schema: 3` and a `supersedes` on every tenth note, in a temporary copy of the script, and note the numbers.
- [ ] **Step 4: Breakdown.** Add the chunk 23 status with the numbers and this chunk's deferred minors. Tick the chunk 22 minor about the missing `search` warnings. Commit: `docs: chunk 23 status`.
- [ ] **Step 5: Live check.** With the local build, in a throwaway workspace with two schema 3 brains: a note superseded in its own brain and one superseded from the other brain. Run `search` as text and `--json`, `doctor --fix`, then `doctor --ci` in each brain folder. Upgrade a schema 2 brain that already uses a `link` field named `supersedes`, and check that its MOC gets the marker in the same step. Put the text output in the PR description.
