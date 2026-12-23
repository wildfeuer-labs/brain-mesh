# Chunk 21: Relation graph and doctor checks — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One relation graph per workspace with outgoing edges and backlinks, three new `doctor` findings that read it, and a `doctor --fix` that repairs a broken relation or `link` target by its file stem.

**Architecture:**
- **One target resolver.** `resolveTarget` decides what a link points at. `linkChecks`, `linksToFor`, the graph and the repair all use it, so they can't disagree.
- **One graph.** `relationGraph(ws)` is built from the loaded workspace, with no cache (ADR 0006). The relation checks read it now; chunks 22 and 23 read it later.
- **Repair is planned, then written.** A pure function computes each repaired note text. `linkChecks` uses the plan to mark a finding `fixable`, and `doctor --fix` writes it. The two always agree.

**Tech Stack:** TypeScript ESM, Node ≥22.12, commander, zod 4, yaml, Vitest.

**Spec:** `docs/spec.md` §5.10 (*Rules*), §8 (*`doctor` checks*, the Relations bullet), §6 (link rules). ADRs 0001, 0005, 0006. Breakdown: [v2 chunk 21](../../plan/v2-breakdown.md).

## Global Constraints

- Spec 8: "a note relating to itself (error); a cycle in `supersedes` or `part_of` (error, listing the cycle); a note superseded by two or more notes (warning); a broken relation or `link` target, which `--fix` repairs when exactly one note in the target brain has its file stem".
- Spec 5.10: "with none or several it stays an error." "`doctor` checks relations but never infers them." Backlinks are "computed when read, never written".
- Finding codes in `src/doctor/codes.ts` are stable: no existing code is renamed, and no existing message changes unless a decision below says so.
- Schema 1 and 2 brains get no new finding. `schema1-baseline.json`, `schema2-baseline.json`, `schema2-baseline-generated.txt` and `schema2-shared-brain.txt` stay as they are.
- Output is deterministic: sorted by plain string comparison (`<`), never by locale.
- `docs/doctor-checks.md` is generated from `codes.ts`: update it with `npx vitest run test/unit/doctor/codes.test.ts -u`, never by hand.
- Write files with the editor tool (bash heredocs mangle backslashes), keep LF endings, and never run `npx prettier`.

## Decisions

1. **`resolveTarget`** (new `src/workspace/targets.ts`) returns one of these for a link of brain `b`, from the workspace-relative path `from`:

   | `kind` | When | Extra fields |
   | --- | --- | --- |
   | `none` | external URL or pure anchor | |
   | `outside` | absolute, leaves the workspace, or not under `brains/` | `inWorkspace: boolean` |
   | `to-personal` | shared brain → `personal` | `path` |
   | `ok` | `path` is in `ws.paths` | `path`, `brain` |
   | `case` | the brain folder differs only in case | `path`, `brain`, `actual` |
   | `unmounted` | the brain has no folder | `path`, `brain` |
   | `missing` | the brain is there, the target isn't | `path`, `brain` |

   The checks run in this order, which is today's order in `linkChecks`. `resolveLink` moves to `src/brain/links.ts`. `linksToFor` keeps its own filter (it needs only the brain id) and changes only its import.
2. **`hasRelations(schema: number | undefined): boolean`** in `src/types/builtin.ts` is `schema >= 3`, false for `undefined`. It replaces the repeated gate in `resolve.ts`, `agents-md.ts` and `links-to.ts` (a deferred minor of chunk 20). `src/types/upgrade.ts` compares two versions and keeps its own conditions.
3. **Graph edges** come from `linkFields` of every note whose place isn't `ignored`, on every schema. Only `ok` and `unmounted` targets become edges; broken and shared → personal ones are doctor findings, not edges. The same `from`, `rel` and `to` counts once, whatever `#fragment` was written. Body links are not in the graph yet: chunk 22 adds them for `related`.
4. **Edge order:** by `from`, then `rel`, then `to`. `incoming` is sorted by `from`, then `rel`.
5. **Which edges are checked:** only `ok` edges whose source brain `hasRelations`. A schema 2 brain's own `supersedes: { kind: link }` gives no new finding.
6. **New codes**, added after `link-shared-to-personal`:

   | Code | Severity | Description | Message |
   | --- | --- | --- | --- |
   | `relation-self` | error | A relation points to the note it is stored on. | `<rel> points to the note itself` |
   | `relation-cycle` | error | Notes form a cycle through `supersedes` or `part_of`. | `<rel> cycle: <a> → <b> → <a>` |
   | `superseded-twice` | warning | Two or more notes supersede the same note, so it is unclear which one is current. | `superseded by <n> notes: <a>, <b>` |

   Paths in messages are workspace-relative. `relation-self` applies to every relation, including a brain's own.
7. **Cycles:** self edges are left out (they have their own finding). For each of `supersedes` and `part_of`, find the strongly connected components with two or more notes. Each component gives one finding **per brain** in it, on that brain's first note by path, so `doctor <brain>` shows it for every brain involved. The message shows the shortest cycle through that note, found by breadth-first search with neighbours in path order. Both walks are iterative, because a chain can be thousands of notes long.
8. **`superseded-twice`** is reported on the superseded note and lists the superseding notes sorted by path. It follows the spec literally: it also warns when one superseding note supersedes the other.
9. **Stem candidates:** `notesByStem(b)` maps a lowercase stem to paths, with the rules `stem-duplicate` uses today (no `ignored` places; none of the names in `NOT_NOTES`). `structureChecks` uses it too.
10. **When a target is repaired.** All must hold; otherwise the finding stays an error that isn't fixable:
    - The value comes from a `link` or `links` field, on any schema. Body links are never repaired.
    - `resolveTarget` says `missing`, and the target path ends in `.md`.
    - Exactly one note of the target brain has the stem, and it isn't the source note itself.
    - The path inside the target brain is a file at the brain's root, or its first folder is a content folder (`areas`, `notes`, `maps`, `projects`, `sources`) or the name of an area in that brain. Without this rule, a note moved from `notes/` to `areas/ci/` with `../../brain-x/notes/a.md` resolves to `brain-x/notes/a.md` inside its *own* brain, and the repair would point it at an unrelated local `a.md`.
    - The source brain is one `--fix` may write: not a `read` mount and not an unlisted folder. This rule is extracted from `planGenerated` as `isWritableBrain(b)`. The brain also needs a readable manifest with a supported schema. `planGenerated` keeps its own manifest recovery, which the repair doesn't use.
    - The edit of Decision 11 succeeds.
11. **The edit** replaces only the scalar's own characters in the frontmatter. Comments, quotes, list style, CRLF, a BOM and the body stay byte-identical.
    - The new value is the relative POSIX path from the source note's folder, through `encodeURI` only when the plain path doesn't resolve to the candidate, plus the old `#fragment` or `?query`.
    - Every scalar of that field with the old value is replaced. Plain and quoted scalars are edited; a block scalar or an alias refuses the edit.
    - The result is parsed again. If anything but those values changed, the edit is refused.
12. **Findings of a repairable target** keep the code `link-broken`, with `fixable: true` and the message `link target <old> does not exist; brain-mesh doctor --fix changes it to <new>`.
13. **`doctor --fix` order:** repair links, reload, regenerate, reload, check. A repaired target can change `links_to`, so the repair comes first. Each repaired note is one entry `{ code: 'link-broken', path }` in `fixed`, before the generated files. A write failure is `W_WRITE_FAILED`, and a symbolic link is never written through, as in `fixGenerated`.
14. **Only `doctor --fix` repairs.** `commit` and `brain upgrade` call `fixGenerated` and must not change notes the user didn't review. Their gate already tells the user to run `doctor --fix`.

## Review Focus

1. **A cross-brain relation on a note that moved to another folder depth** is not repaired to a local note with the same stem. Tested in Task 4.
2. **A note with CRLF endings, a comment and quoted paths** keeps every other byte when it is repaired. Tested in Task 4.
3. **A body link and a relation with the same broken target:** the relation is repaired, and the body link stays an error that isn't fixable. Tested in Task 5.
4. **A `supersedes` chain of 5,000 notes** gives no finding and no stack overflow. Tested in Task 3.
5. **`supersedes: [old.md, old.md#why]`** is one edge, so `old.md` isn't reported as superseded twice. Tested in Tasks 2 and 3.

---

### Task 1: One target resolver, no behaviour change

**Files:**
- Create: `src/workspace/targets.ts`, `src/brain/stems.ts`
- Modify: `src/brain/links.ts`, `src/doctor/checks/links.ts`, `src/doctor/checks/structure.ts`, `src/generate/links-to.ts`, `src/generate/agents-md.ts`, `src/types/builtin.ts`, `src/types/resolve.ts`
- Test: `test/unit/workspace/targets.test.ts` (new), `test/unit/brain/links.test.ts`, `test/unit/brain/stems.test.ts` (new), `test/unit/doctor/checks.test.ts` (the `resolveLink` block moves to `links.test.ts`)

**Interfaces:**
- Produces:
  - `resolveLink(fromPath: string, target: string): string | null` from `src/brain/links.ts`
  - `type ResolvedTarget` (the union of Decision 1) and `resolveTarget(ws: WorkspaceModel, b: BrainModel, from: string, url: string): ResolvedTarget`
  - `notesByStem(b: BrainModel): Map<string, string[]>`, brain-relative paths
  - `hasRelations(schema: number | undefined): boolean`

- [ ] **Step 1: Write the failing tests.**
  - `targets.test.ts`, on `fullWorkspace()`, from a note in `brains/brain-team-platform/areas/ci/`: one case for each `kind` in Decision 1's table, asserting the whole returned object.
  - `stems.test.ts`: two notes `areas/ci/a.md` and `notes/a.md` are both under `a`; `README.md`, `index.md`, `inbox/a.md` and `types/a.md` are left out.
- [ ] **Step 2: Run** `npx vitest run test/unit/workspace/targets.test.ts test/unit/brain`. Expected: FAIL, the modules don't exist.
- [ ] **Step 3: Implement** Decisions 1, 2 and 9. Rewrite `linkChecks` as a `switch` over `resolveTarget(...).kind`, with the same codes and messages as today. Build the case-insensitive folder lookup once per workspace (a `WeakMap`, like `typesOf`), not once per link.
- [ ] **Step 4: Run** `npx vitest run` and `npm run typecheck`. Expected: PASS with no snapshot change.
- [ ] **Step 5: Commit:** `refactor: one link target resolver for doctor and generators`

### Task 2: The relation graph

**Files:**
- Create: `src/relations/graph.ts`
- Test: `test/unit/relations/graph.test.ts` (new)

**Interfaces:**
- Consumes: `resolveTarget` (Task 1), `linkFields`, `typesOf`, `noteType`, `placeOf`.
- Produces:

```ts
export interface RelationEdge {
  /** Workspace-relative POSIX paths. */
  from: string;
  to: string;
  /** The field name. */
  rel: string;
  fromBrain: string;
  toBrain: string;
  /** False when the target's brain isn't mounted. */
  mounted: boolean;
}
export interface RelationGraph {
  edges: readonly RelationEdge[];
  outgoing(path: string): readonly RelationEdge[];
  incoming(path: string): readonly RelationEdge[];
}
export function relationGraph(ws: WorkspaceModel): RelationGraph;
```

- [ ] **Step 1: Write the failing tests**, on `fullWorkspace()` with `brain-team-platform` on schema 3:
  - `outgoing edges are sorted by rel, then target`: a decision with `supersedes: [old-b.md, old-a.md]` and `applies_to: runner-pools.md` gives `applies_to`, then `old-a`, then `old-b`.
  - `incoming lists the backlinks`: `incoming` of `old-a.md` is the one `supersedes` edge. An unknown path gives `[]`.
  - `a target written twice is one edge`: `[old-a.md, old-a.md#why]` (Review Focus 5).
  - `a cross-brain target`: into `brain-handbook` has `toBrain: 'brain-handbook'` and `mounted: true`; into `brain-sre` (not mounted) has `mounted: false`.
  - `broken and shared → personal targets are no edges`.
  - `a brain's own link field is an edge on schema 2`: custom type `runbook` with `service: { kind: link }` gives rel `service`.
  - `notes in inbox/ and types/ have no edges`.
  - `works without parsed links`: the graph of `loadWorkspace(root, { parseLinks: false })` has the same `edges`. `search` needs this in chunk 23.
- [ ] **Step 2: Run** `npx vitest run test/unit/relations`. Expected: FAIL.
- [ ] **Step 3: Implement** Decisions 3 and 4. Build two `Map`s once, so `outgoing` and `incoming` are lookups.
- [ ] **Step 4: Run** `npx vitest run test/unit/relations`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(relations): graph of a workspace with backlinks`

### Task 3: Self relations, cycles and notes superseded twice

**Files:**
- Create: `src/relations/cycles.ts`, `src/doctor/checks/relations.ts`
- Modify: `src/doctor/codes.ts`, `src/doctor/run.ts` (`relationChecks` after `linkChecks`), `docs/doctor-checks.md` (generated)
- Test: `test/unit/relations/cycles.test.ts` (new), `test/unit/doctor/checks.test.ts` (new `CASES`), `test/unit/doctor/codes.test.ts` (49 → 52 checks)

**Interfaces:**
- Consumes: `relationGraph` (Task 2), `hasRelations` (Task 1).
- Produces:
  - `cycleGroups(edges: readonly { from: string; to: string }[]): string[][]`: components of two or more nodes, each sorted, and the groups sorted by first node
  - `shortestCycle(edges: readonly { from: string; to: string }[], start: string): string[]`: starts and ends with `start`
  - `relationChecks(ws: WorkspaceModel): Finding[]`

- [ ] **Step 1: Write the failing tests.**
  - `cycles.test.ts`:
    - `a→b→a` gives `[['a','b']]` and `shortestCycle(…, 'b')` is `['b','a','b']`.
    - Two separate cycles give two groups.
    - `a→b→c→a` with `a→c→a` as a shortcut: `shortestCycle(…, 'a')` is `['a','c','a']`.
    - A diamond `a→b, a→c, b→d, c→d` gives `[]`.
    - A chain of 5,000 nodes gives `[]`, and the same chain closed into a ring gives one group of 5,000 (Review Focus 4).
  - `checks.test.ts` `CASES`, on schema 3 unless noted:
    - `relation-self`: `depends_on: [self.md]` in `self.md`.
    - `relation-cycle`: two decisions that supersede each other give one finding, on the first by path, with the message `supersedes cycle: brains/…/a.md → brains/…/b.md → brains/…/a.md`.
    - The same with `part_of`. A `depends_on` cycle gives nothing.
    - A cycle across two brains, both on schema 3, gives one finding in each. `runChecks(ws, <id>)` shows it for either brain.
    - `superseded-twice` on the target, with both paths in the message. `[old.md, old.md#why]` in one note gives nothing.
    - A schema 2 brain whose `runbook` type declares `supersedes: { kind: link }`, with two notes superseding each other and one relating to itself, gives none of the three codes.
- [ ] **Step 2: Run** `npx vitest run test/unit/relations test/unit/doctor`. Expected: FAIL.
- [ ] **Step 3: Implement** Decisions 5–8. `cycleGroups` is Tarjan's algorithm with an explicit stack.
- [ ] **Step 4: Run** `npx vitest run test/unit/doctor/codes.test.ts -u` and read the diff of `docs/doctor-checks.md`: three new rows only. Then `npx vitest run`. Expected: PASS, baselines unchanged.
- [ ] **Step 5: Commit:** `feat(doctor): report self relations, relation cycles and notes superseded twice`

### Task 4: Plan a stem repair

**Files:**
- Create: `src/brain/frontmatter-edit.ts`, `src/relations/repair.ts`
- Modify: `src/generate/plan.ts` (use `isWritableBrain`), `src/workspace/load.ts` or a small new module for `isWritableBrain`, whichever avoids an import cycle
- Test: `test/unit/brain/frontmatter-edit.test.ts` (new), `test/unit/relations/repair.test.ts` (new)

**Interfaces:**
- Consumes: `resolveTarget`, `notesByStem` (Task 1), `linkFields`.
- Produces:
  - `replaceFieldValues(text: string, changes: readonly { field: string; from: string; to: string }[]): string | null`: the whole note's new text, or null when the edit is refused (Decision 11)
  - `isWritableBrain(b: BrainModel): boolean`
  - `interface LinkRepair { brain: string; path: string; current: string; next: string; changes: { field: string; from: string; to: string }[] }`, `path` workspace-relative
  - `planLinkRepairs(ws: WorkspaceModel, brain?: string): LinkRepair[]`, sorted by path

- [ ] **Step 1: Write the failing tests.**
  - `frontmatter-edit.test.ts`, each asserting the exact resulting text:
    - Plain, single-quoted and double-quoted scalars, a flow list, a block list, and a trailing `# comment`.
    - CRLF endings and a BOM are kept (Review Focus 2).
    - Another field with the same value, and the same text in the body, are not touched.
    - A block scalar (`supersedes: >`), an alias (`*k`) and unparsable frontmatter each give `null`.
  - `repair.test.ts`, on schema 3 unless noted:
    - A target moved from `areas/ci/old.md` to `notes/old.md`: `supersedes: [old.md]` becomes `[../../notes/old.md]`, and `old.md#why` keeps its fragment.
    - A target moved inside another mounted brain is repaired to the new cross-brain path.
    - A `link` field of a custom type on schema 2 is repaired.
    - No plan for: no candidate; two candidates; the source note as the only candidate; a target that isn't `.md`; an unmounted brain; a source in a `read` mount or an unlisted folder.
    - **Review Focus 1:** a note in `areas/ci/` with `applies_to: ../../brain-x/notes/a.md`, where the own brain has a `notes/a.md`, gives no plan. `../other-area/a.md` from `notes/`, where `other-area` is an area of the brain, is repaired.
    - Two broken targets in one note, one repairable: the plan changes only that one.
- [ ] **Step 2: Run** `npx vitest run test/unit/brain/frontmatter-edit.test.ts test/unit/relations/repair.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** Decisions 10 and 11. `parseDocument` from `yaml` gives each scalar's `range` (start, value end) relative to the frontmatter text. Splice from the last range to the first, so earlier offsets stay valid. When one change in a note is refused, plan the others without it.
- [ ] **Step 4: Run** `npx vitest run` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(relations): plan the repair of a moved link target`

### Task 5: `doctor --fix` writes the repair

**Files:**
- Modify: `src/doctor/fix.ts`, `src/doctor/checks/links.ts`, `src/doctor/codes.ts` (`link-broken` description), `src/commands/doctor.ts`, `docs/doctor-checks.md` (generated)
- Test: `test/unit/commands/doctor-fix.test.ts`, `test/unit/doctor/checks.test.ts`

**Interfaces:**
- Consumes: `planLinkRepairs` (Task 4).
- Produces: `fixLinks(ws: WorkspaceModel, brain: string | undefined): Promise<{ fixed: FixedFile[]; warnings: Warning[] }>` in `src/doctor/fix.ts`. It shares one guarded write helper with `fixGenerated`.

- [ ] **Step 1: Write the failing tests** in `doctor-fix.test.ts`, on schema 3:
  - `reports a moved target as fixable`: without `--fix`, the finding is `link-broken` with `fixable: true` and the message of Decision 12.
  - `--fix repairs it`: exit 0, `fixed` contains `{ code: 'link-broken', path }`, and a second `--fix` gives `fixed: []`.
  - `an ambiguous target stays an error`: two candidates, exit 1, `fixable: false`, the note's text unchanged.
  - `a body link stays broken` (Review Focus 3): the same broken target in the text and in `supersedes`. After `--fix` the relation is repaired, and one `link-broken` with `fixable: false` and a line number is left.
  - `repair comes before links_to`: the moved target is in another mounted brain that nothing else links to, and one `--fix` run leaves no finding.
  - `doctor <brain> --fix` doesn't repair a note in another brain.
  - `commit` and `brain upgrade` don't repair: `fixGenerated` alone leaves the note unchanged.
- [ ] **Step 2: Run** `npx vitest run test/unit/commands/doctor-fix.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** Decisions 12–14. The `link-broken` description becomes: `A link points to a file that does not exist, uses an absolute path, or leaves \`brains/\`. \`doctor --fix\` repairs a relation or \`link\` field when exactly one note in the target brain has the file name.` The `--fix` option text becomes `regenerate out-of-date generated content and repair moved relation targets`.
- [ ] **Step 4: Run** `npx vitest run test/unit/doctor/codes.test.ts -u`, check that only the `link-broken` row changed, then `npx vitest run` and `npm run typecheck`. Expected: PASS. The fixable-codes test stays as it is: like `conflict-markers`, `link-broken` is fixable per finding.
- [ ] **Step 5: Commit:** `feat(doctor): --fix repairs a moved relation target by its file stem`

### Task 6: Docs and measurement

**Files:**
- Modify: `README.md`, `docs/spec.md`, `docs/plan/v2-breakdown.md`

- [ ] **Step 1: README.** In *Commands*, the `doctor` row says that `--fix` also repairs a relation or `link` field whose target moved, when exactly one note in the target brain has its file name. In *Why brain-mesh*, "more than 40 rules" becomes "more than 50 rules" (there are 52). Fix anything else that is now wrong.
- [ ] **Step 2: Spec.** §5.10, the repair bullet gains: "A path whose first folder is neither a content folder nor an area of that brain is left alone: it was probably written for another brain." §8, the Relations bullet gains: "The first three apply to brains on schema 3."
- [ ] **Step 3: Measure.** `npm run build`, then `node scripts/bench-search.mjs 5000 3`. Compare with chunk 20 (`search` 883 ms, `doctor` 2202 ms). `search` doesn't build the graph yet and must not change noticeably. If `doctor` is more than 20 % slower, find out why before going on.
- [ ] **Step 4: Breakdown.** Add the chunk 21 status with the numbers, tick the `schema >= 3` helper under *Deferred minors from chunk 20*, and list this chunk's own deferred minors. Commit: `docs: chunk 21 status`.
- [ ] **Step 5: Live check.** With the local build, in a throwaway workspace with a schema 3 brain: move a superseded note to another folder with `git mv`, run `doctor`, then `doctor --fix`, and read the `git diff`. Only the one path may change. Put the result in the PR description.
