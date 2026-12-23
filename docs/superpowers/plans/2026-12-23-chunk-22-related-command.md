# Chunk 22: The `related` command — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `brain-mesh related <note-path>` lists what a note relates to, what points at it and its plain links, up to three hops and across brains.

**Architecture:**
- **The graph gains body links on request.** `relationGraph(ws, { bodyLinks: true })` adds them with `rel: 'link'`. Without the option it returns what it does today, so the doctor checks don't change.
- **A pure walk.** `relatedNotes` does a breadth-first walk over that graph and returns plain data. The command only parses options, finds the note and prints.
- **Shared with `search`.** Reading a note's title, leaving out generated blocks and `--brain` move out of `search` into small modules that both commands use.

**Tech Stack:** TypeScript ESM, Node ≥22.12, commander, yaml, Vitest.

**Spec:** `docs/spec.md` §5.10 (*Reading*, last paragraph), §8 (`related` row), §6 (link rules). ADR 0006. Breakdown: [v2 chunk 22](../../plan/v2-breakdown.md).

## Global Constraints

- Spec 8: "A note's outgoing relations, backlinks and body links (`rel: "link"`), up to `--depth` hops (default 1, at most 3), optionally one relation only; targets in brains that aren't mounted are reported as `unmounted`".
- Spec 5.10: "Brains on schema 1 and 2 keep working: `related` returns their body links and `link` fields." Backlinks are "computed when read, never written".
- ADR 0006: no cache. The command reads the files on every run and writes nothing.
- Output is deterministic: sorted by plain string comparison (`<`), never by locale.
- `search` output and every `doctor` finding stay exactly as they are.
- `--json` prints one envelope. Error codes are `E_*`, warning codes `W_*` (`src/output.ts`).
- Write files with the editor tool (bash heredocs mangle backslashes), keep LF endings, and never run `npx prettier`.

## Decisions

1. **Which body links count:** links and link definitions in the note's text (`note.links`) that lead to a `.md` file, as `resolveTarget` reads them. Images, folders and external URLs are left out.
2. **Generated blocks don't count.** A link inside `<!-- brain-mesh:… -->` markers is not an edge. Generated MOC lists link every note of an area, so they would make each README a backlink of every note, and two hops would return the whole area. Links a person wrote in a README, map or index do count.
3. **What is an entry:** an edge whose other end is a `.md` file on disk or an unmounted `.md` target. This also applies to relations, because a `link` field may point to a folder. Self edges, broken links and shared → personal links are left out; `doctor` reports those.
4. **The walk:** breadth-first from the start note, along edges in both directions.
   - Each edge is listed once, at the hop where it is first met. A note can appear several times, once per edge.
   - Each note is walked from once, so cycles end.
   - An unmounted target is listed and not walked from.
   - `hop` is 1 for the start note's own edges.
5. **Entry order:** by `hop`, then `via`, then `out` before `in`, then `rel`, then `path`.
6. **`--rel <name>`** keeps edges of that name for the whole walk; `link` means body links. A name that isn't `link`, one of `RELATION_FIELDS` or a `link`/`links` field of a type in a loaded brain is `E_USAGE`: `unknown relation: <name>; known: <sorted, comma-separated>`. An empty result for a typo would read as "nothing supersedes this".
7. **A `link` field named `link`** gives entries with the same `rel` as body links. The two are not told apart, and one that has the same target counts once.
8. **`--brain <ids>`** keeps entries whose `brain` is listed, and the walk goes only through those. The start note may be in any brain, so "who in brain-x points at my note?" works. Parsing, `E_UNKNOWN_BRAIN` and `W_BRAIN_MISSING` are those of `search`. The id of a mount that isn't cloned keeps its `unmounted` entries.
9. **`--depth <n>`:** a whole number from 1 to 3, otherwise `E_USAGE`: `--depth must be 1, 2 or 3`.
10. **`<note-path>`** is a path from the current folder, or else from the workspace root, which is the form `search` prints. Absolute paths and `\` on Windows work. It must be a markdown file of a loaded brain, otherwise `E_NOTE_NOT_FOUND` (new, exit 1): `no note at <argument>`. When a note's path differs only in case, the message adds `; did you mean <path>?`.
11. **Body links are parsed only when needed.** With a `--rel` other than `link`, the command loads the workspace with `parseLinks: false`, as `search` does.
12. **No limit on the number of entries.** The spec has none, and a list cut short would hide the newest note of a chain. The default depth of 1 keeps it small.

## Review Focus

1. **A generated README list** gives no backlink, but a link someone wrote in the same README does. Tested in Tasks 1 and 2.
2. **A cycle or a diamond at depth 3** ends, and lists every edge once. Tested in Task 2.
3. **`.\brains\x\notes\a.md` and a path relative to a subfolder** find the note on Windows. Tested in Task 3.
4. **A misspelled `--rel superseeds`** is an error, not an empty answer. Tested in Task 3.
5. **A target file that exists but couldn't be read, or whose brain isn't loaded because `mesh.yaml` is invalid,** is listed without title and summary, and nothing crashes. Tested in Task 2.

---

### Task 1: Body links in the graph, and helpers shared with `search`

**Files:**
- Create: `src/brain/generated.ts`, `src/brain/head.ts`, `src/workspace/select.ts`
- Modify: `src/relations/graph.ts`, `src/search/search.ts`
- Test: `test/unit/relations/graph.test.ts`, `test/unit/brain/generated.test.ts` (new), `test/unit/brain/head.test.ts` (new)

**Interfaces:**
- Produces:
  - `withoutGenerated(text: string): string` from `src/brain/generated.ts`: every generated block replaced by as many empty lines. This is the `BLOCK` replacement of `search.ts`, moved.
  - `interface NoteHead { title: string; type: string | null; summary: string | null }` and `noteHead(path: string, body: string, frontmatter: Record<string, unknown> | null): NoteHead` from `src/brain/head.ts`. `body` has no frontmatter and no generated blocks. The rules are those of `score` in `search.ts`, with `FENCE`.
  - `selectBrains(ws: WorkspaceModel, ids?: readonly string[]): { brains: BrainModel[]; warnings: Warning[] }` from `src/workspace/select.ts`: the brain order, `E_UNKNOWN_BRAIN` and `W_BRAIN_MISSING` of `searchWorkspace`, moved.
  - `parseBrainIds(value: unknown): string[] | undefined` from `src/workspace/select.ts`: the `--brain` parsing of `commands/search.ts` with its `E_USAGE`, moved.
  - `BODY_LINK = 'link'` and `relationGraph(ws: WorkspaceModel, o?: { bodyLinks?: boolean }): RelationGraph` from `src/relations/graph.ts`

- [ ] **Step 1: Write the failing tests.**
  - `generated.test.ts`: a text with an `index` block keeps its line count, the lines of the block are empty, and the lines around it are unchanged. An unclosed block stays as it is.
  - `head.test.ts`: the title is the first `# ` heading; a heading in a code fence is skipped; without a heading it is the file stem; a `summary` that isn't a string is `null`.
  - `graph.test.ts`:
    - `body links are edges only on request`: a note with `[x](old-a.md)` gives no edge without the option, and one `link` edge with it.
    - `links in a generated block are no edges` (Review Focus 1): a README with a block linking `old-a.md` and, outside it, a link to `old-b.md` gives one edge, to `old-b.md`.
    - `a body link and a relation to the same note are two edges`.
    - `images, folders and external links are no edges`.
- [ ] **Step 2: Run** `npx vitest run test/unit/relations/graph.test.ts test/unit/brain`. Expected: FAIL.
- [ ] **Step 3: Implement** Decisions 1 and 2 and the moves. A link counts when its line isn't empty in `withoutGenerated(note.text)`. The `.md` rule applies here to body links only; relation edges stay as they are for the doctor checks.
- [ ] **Step 4: Run** `npx vitest run` and `npm run typecheck`. Expected: PASS, with no change to the `search` and `doctor` tests.
- [ ] **Step 5: Commit:** `feat(relations): body links in the graph, note head shared with search`

### Task 2: The walk

**Files:**
- Create: `src/relations/related.ts`
- Test: `test/unit/relations/related.test.ts` (new)

**Interfaces:**
- Consumes: `relationGraph`, `BODY_LINK`, `noteHead`, `withoutGenerated`, `selectBrains` (Task 1).
- Produces:

```ts
export interface RelatedEntry {
  /** 1 for an edge of the start note. */
  hop: number;
  /** The relation, or `link` for a link in the text. */
  rel: string;
  /** `out`: stored on `via`. `in`: a backlink, stored on `path`. */
  direction: 'out' | 'in';
  /** The note the walk came from; workspace-relative, like `path`. */
  via: string;
  path: string;
  brain: string;
  /** Null, like `type` and `summary`, when the note isn't loaded. */
  title: string | null;
  type: string | null;
  summary: string | null;
  /** True when the brain of `path` isn't mounted. */
  unmounted: boolean;
}
export interface RelatedData {
  path: string;
  brain: string;
  title: string;
  type: string | null;
  summary: string | null;
  rel: string | null;
  depth: number;
  /** Ids of the brains walked, in the order `search` uses. */
  brains: string[];
  related: RelatedEntry[];
}
/** `start` is the workspace-relative path of a loaded note. */
export function relatedNotes(
  ws: WorkspaceModel,
  start: string,
  o?: { rel?: string; depth?: number; brains?: readonly string[] },
): { data: RelatedData; warnings: Warning[] };
/** Every name `--rel` accepts, sorted. */
export function knownRelations(ws: WorkspaceModel): string[];
```

- [ ] **Step 1: Write the failing tests**, on `fullWorkspace()` with the brains a test uses on schema 3, comparing whole entries:
  - `a supersedes chain across two brains` (the chunk's done-when): `brain-team-platform/areas/ci/new.md` supersedes a note in `brain-handbook`, which supersedes one in `brain-sre` (not mounted). With `{ rel: 'supersedes', depth: 2 }` from `new.md`: hop 1 in `brain-handbook` with `unmounted: false` and its title and summary, hop 2 in `brain-sre` with `unmounted: true` and `null` for title, type and summary. Depth 3 gives the same.
  - `from the oldest note, the chain is read backwards`: the entries have `direction: 'in'`.
  - `the default is one hop, both directions and body links`: one entry each for an outgoing relation, a backlink, an outgoing body link and an incoming body link, in the order of Decision 5.
  - `a cycle and a diamond end, with every edge once` (Review Focus 2): `a→b→c→a`, and `a→b, a→c, b→d, c→d`, both at depth 3.
  - `a self relation, a broken link, a link to a folder and shared → personal are left out`.
  - `a generated list is no backlink` (Review Focus 1): `runner-pools.md` of the fixture has no entry for `areas/ci/README.md`, and gets one when that README links it outside the block.
  - `brains limits the entries and the walk`: with `['brain-team-platform']`, a note reachable only through `brain-handbook` isn't listed. A start note outside the list still works. An unknown id is `E_UNKNOWN_BRAIN`. For a mount in `mesh.yaml` that isn't cloned, its `unmounted` entries stay and `W_BRAIN_MISSING` is given.
  - `schema 1 and 2`: body links and a custom type's `link` field are listed.
  - `a target that isn't loaded` (Review Focus 5): an unreadable file (`loadWorkspace` with a failing `readText`), and a personal note linking into a brain on disk while `mesh.yaml` is invalid, each give `title: null` and `unmounted: false`.
  - `knownRelations` holds `link`, the four core relations and a custom `link` field, sorted.
- [ ] **Step 2: Run** `npx vitest run test/unit/relations/related.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** Decisions 3–5, 7 and 8. Build a path → note map once, and compute a head only for notes that are listed.
- [ ] **Step 4: Run** `npx vitest run test/unit/relations` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(relations): walk from a note over relations, backlinks and links`

### Task 3: The command

**Files:**
- Create: `src/commands/related.ts`, `src/workspace/find-note.ts`
- Modify: `src/commands/index.ts` (after `searchCommand`), `src/output.ts` (`NoteNotFound: 'E_NOTE_NOT_FOUND'`)
- Test: `test/unit/commands/related.test.ts` (new), `test/unit/workspace/find-note.test.ts` (new)

**Interfaces:**
- Consumes: `relatedNotes`, `knownRelations` (Task 2), `parseBrainIds` (Task 1).
- Produces: `relatedCommand: CommandDef`; `findNote(ws: WorkspaceModel, cwd: string, arg: string): string` (the workspace-relative path, or a thrown `CliError`).

- [ ] **Step 1: Write the failing tests.**
  - `find-note.test.ts`: the path `search` prints, from the root and from inside a brain; a path relative to `brains/personal/notes`; an absolute path; `./brains/…`; on Windows only, `.\brains\…` (Review Focus 3). Not found: a missing file, a folder, a file outside `brains/`, and a wrong-case path with `did you mean`. When both readings exist, the current folder wins.
  - `related.test.ts`:
    - `--json`: exit 0, `command: 'related'`, and `data` as in Task 2.
    - `--rel supersedes --depth 2`: the cross-brain chain with its `unmounted` entry.
    - `--rel superseeds`: exit 2, `E_USAGE`, and the message lists the known names (Review Focus 4). `--rel supersedes` in a workspace with only schema 1 brains: exit 0 and no entries.
    - `--depth 0`, `4`, `1.5` and `x`: exit 2 with the message of Decision 9. An empty `--brain`: the message of `search`.
    - A missing note: exit 1, `E_NOTE_NOT_FOUND`. Outside a workspace: `E_NO_WORKSPACE`.
    - Human output, exactly:

```
brains/brain-team-platform/areas/ci/new.md  New plan
1 → supersedes  brains/brain-handbook/areas/engineering/mid.md  Middle plan
2 → supersedes  brains/brain-sre/notes/old.md  (not mounted)  via brains/brain-handbook/areas/engineering/mid.md
related: 2 links
```

- [ ] **Step 2: Run** `npx vitest run test/unit/commands/related.test.ts test/unit/workspace/find-note.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** Decisions 6 and 9–11.
  - The description is `list what a note relates to, what points at it, and its links`.
  - Options: `--rel <name>` (`only this relation; link for links in the text`), `--depth <n>` (`how many hops to follow, 1 to 3`, default `1`), `--brain <ids>` (`comma-separated brain ids to follow (default: all)`).
  - A text line is `<hop> <→ or ←> <rel>  <path>  <summary, else title, else the path's file name>`. For an unmounted target the last part is `(not mounted)`. From hop 2 it ends with `  via <via>`. The first line shows the start note, the last one `related: <n> link` or `links`.
- [ ] **Step 4: Run** `npx vitest run` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat: related command`

### Task 4: Docs and measurement

**Files:**
- Modify: `README.md`, `docs/spec.md`, `docs/plan/v2-breakdown.md`, `scripts/bench-search.mjs`

- [ ] **Step 1: README.** In *Commands*, add a `related` row after `search`: what it lists, `--rel`, `--depth`, `--brain`, `unmounted`, `E_NOTE_NOT_FOUND`, and that generated lists don't count. *Why brain-mesh* waits for chunk 24, when the skills use the command.
- [ ] **Step 2: Spec.** §5.10 *Reading* gains: "Links in generated lists don't count: they would make every README a backlink of all its notes." The §8 row gains: "`--brain` limits the brains the walk goes through; the start note may be in any."
- [ ] **Step 3: Measure.** Add a line `related` to the bench, on `brains/personal/areas/work/note-0.md`, and one with `--rel supersedes`. Keep the generated brain as it is, so the older numbers stay comparable. `npm run build`, then `node scripts/bench-search.mjs 5000 3`. `related` must not be slower than `doctor`, and `search` must not change noticeably (chunk 21: 830 ms and 2219 ms).
- [ ] **Step 4: Breakdown.** Add the chunk 22 status with the numbers and this chunk's deferred minors. Tick the chunk 21 minor about edge ends that aren't notes if the tests now pin it. Commit: `docs: chunk 22 status`.
- [ ] **Step 5: Live check.** With the local build, in a throwaway workspace with two schema 3 brains: a `supersedes` chain across both, run once from the newest and once from the oldest note, as text and with `--json`. Put the text output in the PR description.
