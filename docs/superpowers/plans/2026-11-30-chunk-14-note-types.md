# Chunk 14: Note types defined in brains — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Brains on schema 2 define custom note types and type extensions in `types/`; `doctor` checks notes against them; a brain upgrade moves brains from schema 1 to 2; the define-type skill helps write a type.

**Architecture:**
- **One new module, `src/types/`.** Built-in types are code tables keyed by schema version. A brain's type files are parsed and merged with them into one `TypeSet` per brain. Everything else (doctor, generators, upgrade) only consumes a `TypeSet`.
- **Doctor:** the workspace model also loads `types/*.yaml`. The frontmatter check keeps the base fields in zod and checks type fields with a small validator. Fields of kind `link` go through the existing link check.
- **Generators:** schema-2 brains get new rule text and a `brain-mesh:types` block in `AGENTS.md`. Schema-1 output stays byte-identical (ADR 0001).
- **Brain upgrade:** one function upgrades a brain on disk. `brain upgrade <id>` sends the result through the existing PR or direct-commit routes. `upgrade` applies it to the personal brain.

**Tech Stack:** TypeScript ESM, Node ≥22.12, commander, zod 4, yaml, semver, execa, Vitest.

**Spec:** `docs/spec.md` §5.9 (all of it), plus §5.1 (`types/` row), §5.3, §5.6 (last sentence), §8 (`upgrade` and `brain upgrade` rows, the "Note types" and "info" doctor bullets), §7.5 (define-type). ADR 0004; ADR 0001 for determinism.

## Global Constraints

- Spec 5.9: "Type definitions need `schema: 2`; schema 2's built-in types are the same as schema 1's. A brain on schema 1 is valid without `types/` and keeps working unchanged."
- Spec 5.9: "Built-in types are frozen per schema version." Everything generated inside a brain depends only on its schema and its own files (ADR 0001), never on the core version.
- Spec 5.9 kinds, exactly: `string`, `number`, `boolean`, `date` (`YYYY-MM-DD`), `list` (of strings), `enum` (one of `values`), `link`.
- Spec 5.9: "Frontmatter keys that no definition declares stay allowed"; person notes in shared brains keep the fixed key set of 5.6.
- Spec 8: info findings "never change the exit code".
- Spec 5.9: a shared brain "is only upgraded by `brain upgrade <id>`, which opens a PR (unpublished: a direct commit)"; the personal brain "is upgraded by `upgrade` together with the workspace".
- Every command keeps `--json` output in the existing envelope. Error codes are `E_*` and warnings are `W_*` (`src/output.ts`). Finding codes are stable once added (`src/doctor/codes.ts`).
- Bash heredocs mangle backslashes in this repo's tooling. Write files with the editor tool, and never run `npx prettier`.

## Decisions

1. **Built-in types are a code table, `BUILTIN_TYPES[schema]`,** in `src/types/builtin.ts`. Entries 1 and 2 are the same array. `SUPPORTED_SCHEMA` becomes 2. Cost if wrong: a later schema copies the array and edits the copy.
2. **Base fields stay in zod.** `NoteFrontmatterSchema` keeps `summary`, `updated`, `maps`, `project`, `sources`, `owner` as they are, and `type` becomes `z.string().min(1)`. Type-specific fields are checked by `checkFields` (Task 3). Extensions may set `required: true` on a base optional field. That one rule is checked by `checkFields` too.
3. **`person`'s built-in fields:** `name`, `role`, `team` and `contact` are `string`, all optional. `responsibilities` has kind `any`, which only the core can use and a type file cannot. The reason is that existing notes use both a string and a list (`test/fixtures/scenarios/shared/brain-sandbox/notes/ben-okafor.md` vs `test/fixtures/workspace-full/.../jane-doe.md`).
4. **Built-in descriptions and homes** (exact copy, used in the types block):

   | Type | Description | Lives in |
   | --- | --- | --- |
   | note | A piece of knowledge: a fact, an explanation or an idea. | an area or `notes/` |
   | decision | A decision that was made, with its reasons and the options set aside. | an area or `notes/` |
   | howto | Steps to get something done. | an area or `notes/` |
   | person | Who someone is and what they are responsible for. | an area or `notes/` |
   | area | The README of an area: what it covers and its key notes. | `areas/<area>/README.md` |
   | map | A MOC for a topic that cuts across areas. | `maps/` |
   | project | A MOC for one finite piece of work. | `projects/` |
   | source | A book, talk, article or kept capture. | `sources/` |

   Custom types live "in an area or `notes/`".
5. **Schema-1 brains are not touched.** For them `typesOf` returns the built-ins only, and a `types/` folder there gives a single `types-schema-too-old` finding while its files are ignored. The agents block, CODEOWNERS and MOCs of a schema-1 brain stay byte-identical. Task 4 has a test that pins this.
6. **`types/` layout:** a flat folder holding `README.md`, `<name>.yaml` and `<name>.md` only. Any other file or any subfolder is `type-definition-invalid`. `placeOf` returns `ignored` for everything under `types/`, so templates never get note, link or stem-duplicate checks. `types` joins `CONTENT_FOLDERS`, so file names are checked for kebab-case.
7. **CODEOWNERS doesn't change.** Its `* <brain owner>` line already covers `/types/`, because no area rule matches it. A test pins this instead of adding a redundant line.
8. **Fields of kind `link`:** the value is a string path relative to the note's folder. `linkChecks` resolves it with `resolveLink` and reports it with the existing codes (`link-broken`, `link-unmounted`, `link-shared-to-personal`), with no line number. A value that is not a string is `field-invalid`.
9. **`enum` values are compared as strings**, since YAML reads `values: [1, 2]` as numbers. A definition's `values` must be a non-empty list of scalars.
10. **New brains start at schema 2** with `types/README.md` (from `templates/brain/types-README.md`). This applies to `brain new` and to the personal brain of `init`.
11. **Brain upgrade, error codes:**
    - `brain upgrade personal` fails with `E_USAGE` and the message "the personal brain is upgraded by brain-mesh upgrade".
    - A `read` mount fails with `E_READ_ONLY`.
    - Uncommitted changes in the brain fail with `E_MOUNT_DIRTY`, and nothing is written.
    - A field collision fails with a new `E_TYPE_COLLISION` code, listing every collision as `types/<type>.yaml: <field> is now a core field of kind <k>`.
    - A brain already on the target schema is a no-op with `upgraded: false`.
    - Commit message: `Upgrade brain schema from <from> to <to>`. PR body: `Brains on schema <to> need brain-mesh <running version> or newer; every contributor has to upgrade before working in this brain.`
12. **Collision with the same kind:** the brain's field is removed from its extension file with the `yaml` Document API, so comments are kept. If the extension then has no fields left, the file is deleted.
13. **Personal brain in `upgrade`:** the personal brain is upgraded after the render, as a second commit, `Upgrade personal brain schema from <from> to <to>`, containing only `brains/personal/` paths. That keeps the mixed-commit hook quiet. `UpgradeData` gains `brainUpgrade: { from: number; to: number } | null`. `--dry-run` reports it and writes nothing.

## Review Focus

- **Existing schema-1 brains after the core update:** `doctor` on the unchanged `workspace-full` fixture reports exactly the findings it did before, and `--fix` writes nothing. Test in Task 4.
- **A person note whose `responsibilities` is a string, and one where it's a list:** both pass. Test in Task 3.
- **A type file with CRLF line endings or a BOM** (saved on Windows) parses like LF. Test in Task 1.
- **`type: Recipe` (wrong case) or a typo:** gives `type-unknown`, and the message lists the known types. Test in Task 3.
- **`brain upgrade` on a brain with uncommitted changes:** refused, and nothing on disk changes. Test in Task 6.

---

### Task 1: Type tables, definitions and resolution

**Files:**
- Create: `src/types/model.ts`, `src/types/builtin.ts`, `src/types/definition.ts`, `src/types/resolve.ts`
- Modify: `src/schemas/brain.ts` (`SUPPORTED_SCHEMA = 2`)
- Test: `test/unit/types/resolve.test.ts`

**Interfaces:**
- Produces (`model.ts`):
  ```ts
  export type FieldKind = 'string' | 'number' | 'boolean' | 'date' | 'list' | 'enum' | 'link';
  export interface FieldSpec { kind: FieldKind | 'any'; required: boolean; values?: string[] }
  export type Template = { kind: 'core'; path: string } | { kind: 'brain'; path: string } | null; // core: `.mesh/templates/notes/<t>.md`; brain: `types/<t>.md`
  export interface NoteType { name: string; origin: 'builtin' | 'extended' | 'custom'; structural: boolean; description: string; home: string; fields: Map<string, FieldSpec>; template: Template }
  export interface TypeProblem { code: 'type-definition-invalid' | 'type-template-orphan' | 'types-schema-too-old'; path: string; message: string } // path brain-relative
  export interface TypeSet { types: Map<string, NoteType>; knowledge: string[]; problems: TypeProblem[] } // knowledge sorted
  ```
- Produces (`builtin.ts`): `BASE_FIELDS: readonly string[]` (`type, summary, updated, maps, project, sources, owner`); `interface BuiltinType { name: string; structural: boolean; extendable: 'yes' | 'personal-only' | 'no'; description: string; home: string; fields: Record<string, FieldSpec> }`; `BUILTIN_TYPES: Readonly<Record<number, readonly BuiltinType[]>>`, with the values from Decisions 3 and 4.
- Produces (`definition.ts`): `parseDefinition(text: string, o: { extension: boolean }): { ok: true; description?: string; fields: [string, { kind?: FieldKind; required?: boolean; values?: string[] }][] } | { ok: false; message: string }`. Fields come back in file order.
- Produces (`resolve.ts`): `resolveTypes(i: { schema: number; brainType: 'personal' | 'shared'; typeFiles: ReadonlyMap<string, string>; typesEntries: readonly string[] }, builtins = BUILTIN_TYPES): TypeSet`. `typeFiles` maps `types/<n>.yaml` to its text. `typesEntries` lists every brain-relative file and folder under `types/`.

- [ ] **Step 0: Pin the schema-1 baseline before changing anything.** Create `test/unit/doctor/schema1-baseline.test.ts`.
  - It runs `runChecks` on a fresh `fullWorkspace()` and compares the `error` and `warning` findings (code, brain, path) with `toMatchFileSnapshot('__snapshots__/schema1-baseline.json')`. Info findings, which arrive in Task 7, are excluded.
  - It asserts that `planGenerated` plans no file whose `next` differs from `current`.
  - Run it with `-u` once, check that it passes on the unchanged code, and commit it with the message `test: pin doctor output for schema-1 brains`.

- [ ] **Step 1: Write the failing tests** in `test/unit/types/resolve.test.ts`:
  - `schema 1 and 2 give the same built-ins`: `resolveTypes({schema:1,...empty})` and the schema-2 call give equal `types`, and `knowledge` is `['decision','howto','note','person']`.
  - `a custom type merges with the base`: the spec's `recipe.yaml` example gives `types.get('recipe')` with `origin:'custom'`, `structural:false`, home `an area or notes/`, fields `servings` (number, required), `ingredients` (list, required), `cuisine` (enum, `values` `['italian','japanese','german','other']`), `source_url` (string), and `template: null`. With `types/recipe.md` in the entries, the template is `{kind:'brain', path:'types/recipe.md'}`.
  - `an extension adds fields and requires a base field`: the spec's `howto.yaml` gives `origin:'extended'`, `estimated_time` (string, optional), and `owner` with `required: true`. The template stays `{kind:'core', path:'.mesh/templates/notes/howto.md'}`, or becomes `types/howto.md` when that file exists.
  - `built-in template override without an extension`: entries `['types/howto.md']` give `origin:'builtin'` and the brain template.
  - The following each give one `type-definition-invalid` problem whose message names the reason: a custom type without `description`; `description` in an extension; the file `area.yaml`; `person.yaml` in a shared brain (while personal is OK); `Recipe.yaml`; a custom type declaring `summary`; an extension declaring `summary: { required: false }` (it may not make a required field optional); an extension giving a base field a `kind`; an extension changing a core field's kind; `kind: any`; `enum` without `values`; `values` without `kind: enum`; unparseable YAML; `types/sub/x.yaml`; `types/notes.txt`.
  - `orphan template`: `types/foo.md` alone gives `type-template-orphan`, while `types/README.md` gives nothing.
  - `schema 1 with types/`: gives one `types-schema-too-old` problem at path `types`, and only the built-ins.
  - `enum values are strings`: `values: [1, 2]` gives `['1','2']`.
  - `CRLF and BOM`: the recipe file with `\r\n` line endings and a leading BOM resolves the same as with LF.
- [ ] **Step 2: Run** `npx vitest run test/unit/types/resolve.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the four files and set `SUPPORTED_SCHEMA = 2`. Use zod for the file shape and `yaml`'s `parse` after stripping a BOM. An invalid file is skipped (its type doesn't exist), and the rest still resolve.
- [ ] **Step 4: Run** the test file and `npx vitest run`. Expected: PASS. Fix any test that asserted `SUPPORTED_SCHEMA` was 1 by asserting the new value.
- [ ] **Step 5: Commit:** `git add src/types src/schemas/brain.ts test/unit/types && git commit -m "feat(types): built-in type tables and brain type resolution"`

### Task 2: Workspace model, layout and type-file findings

**Files:**
- Create: `src/types/brain-types.ts`
- Modify: `src/workspace/load.ts`, `src/doctor/layout.ts`, `src/doctor/codes.ts`, `src/doctor/run.ts`, `src/doctor/checks/structure.ts`, `src/render/brain.ts` (the `BrainModel` literal), `docs/doctor-checks.md` (regenerated)
- Test: `test/unit/doctor/checks.test.ts` (new `CASES`), `test/unit/types/brain-types.test.ts`

**Interfaces:**
- Consumes: `resolveTypes`, `TypeSet` (Task 1).
- Produces: `BrainModel.typeFiles: Map<string, string>` (`types/*.yaml` → text, sorted). `typesOf(b: BrainModel): TypeSet`, memoized per model in a `WeakMap`; a brain without a manifest is treated as schema 1. `typeChecks: CheckFn`, which emits `TypeSet.problems` as findings at `wsPath(b.dir, p.path)`. New codes: `type-definition-invalid` (error), `type-template-orphan` (warning), `types-schema-too-old` (error), with the descriptions of the spec's §8 bullet.

- [ ] **Step 1: Write the failing tests.**
  - Add `CASES` in `checks.test.ts` for each new code, using `writeFiles` into `brains/brain-team-platform/types/`, with the fixture's `brain.yaml` set to `schema: 2` (or kept at 1 for `types-schema-too-old`).
  - Add a case where `types/recipe.md` next to `types/recipe.yaml` gives no findings at all. That pins that `types/` is `ignored`, with no `note-misplaced`, `frontmatter-missing` or `stem-duplicate` (when `notes/recipe.md` also exists).
  - Add a case where `types/Recipe.yaml` gives `filename-not-kebab`.
  - `brain-types.test.ts`: `typesOf` returns the same object for the same model on repeated calls.
- [ ] **Step 2: Run** `npx vitest run test/unit/doctor test/unit/types`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `load.ts` reads `types/*.yaml` texts the way it reads notes (bounded, with `W_FILE_UNREADABLE` on failure).
  - `placeOf` returns `ignored` for `types/**`, and `types` joins `CONTENT_FOLDERS`.
  - `typeChecks` is added to `CHECK_FNS`.
  - Regenerate `docs/doctor-checks.md` by running `npx vitest run test/unit/doctor/codes.test.ts -u`.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit:** `git add src test docs/doctor-checks.md && git commit -m "feat(doctor): load types/ and report invalid type definitions"`

### Task 3: Notes checked against their type

**Files:**
- Create: `src/types/validate.ts`
- Modify: `src/schemas/note.ts`, `src/doctor/checks/frontmatter.ts`, `src/doctor/checks/links.ts`, `src/doctor/layout.ts`, `src/doctor/codes.ts`, `docs/doctor-checks.md`
- Test: `test/unit/types/validate.test.ts`, `test/unit/doctor/checks.test.ts`

**Interfaces:**
- Consumes: `typesOf`, `NoteType`, `FieldSpec`.
- Produces: `checkFields(fm: Record<string, unknown>, t: NoteType): { code: 'field-missing' | 'field-invalid'; field: string; message: string }[]`, and `linkFields(fm: Record<string, unknown>, t: NoteType): { field: string; value: string }[]`. `placeOf(path)` keeps its signature, but `{ kind: 'note' }` now carries `allowed: readonly string[] | 'knowledge'`. New codes: `type-unknown`, `field-missing`, `field-invalid` (all errors).

- [ ] **Step 1: Write the failing tests.**
  - `validate.test.ts`, one assertion per kind:
    - `number` rejects `"4"`;
    - `boolean` rejects `"yes"`;
    - `date` rejects `2026-02-30` and accepts a YAML date (the `yaml` parser returns a string here, so assert on a string);
    - `list` rejects `[1]` and `"a"`;
    - `enum` accepts `italian` and rejects `french`, and the message lists the allowed values;
    - `any` accepts a string and a list;
    - a missing required field gives `field-missing` with the field's name;
    - a key nobody declared gives nothing.
  - `checks.test.ts` (brain on schema 2, with the `recipe.yaml` example):
    - a recipe without `servings` gives `field-missing`;
    - `servings: four` gives `field-invalid`;
    - `type: Recipe` gives `type-unknown`, with the message `unknown type Recipe; this brain knows: area, decision, howto, map, note, person, project, recipe, source`;
    - a recipe in `maps/` gives `type-folder-mismatch`;
    - a recipe in `notes/` and in `areas/ci/` gives nothing;
    - a `link` field pointing to a missing note gives `link-broken` at the note's path;
    - in the shared fixture, a link field pointing to `../../personal/notes/x.md` gives `link-shared-to-personal`;
    - `person` notes with `responsibilities` as a string and as a list both pass;
    - a schema-1 brain with a note `type: recipe` gives `type-unknown` (the built-ins only).
- [ ] **Step 2: Run** `npx vitest run test/unit/types test/unit/doctor`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `type: z.string().min(1)` in `NoteFrontmatterSchema`, and drop `NOTE_TYPES` from it.
  - In `frontmatterChecks`: an unknown type gives `type-unknown` and then `continue`. `'knowledge'` resolves to `typesOf(b).knowledge`. Run `checkFields` for every note.
  - `linkChecks` adds `linkFields` targets to each note's links, with no `line`.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS, with `doctor-checks.md` regenerated as in Task 2.
- [ ] **Step 5: Commit:** `feat(doctor): check notes against their brain's types`.

### Task 4: `AGENTS.md` rules and types block for schema 2; body-only templates

**Files:**
- Modify: `src/generate/agents-md.ts`, `src/generate/blocks.ts` (the `name` union gains `'types'`), `templates/notes/*.md`, `skills/ingest/SKILL.md`
- Test: `test/unit/generate/agents-md.test.ts`, `test/unit/generate/codeowners.test.ts`, `test/unit/doctor/checks.test.ts`

**Interfaces:**
- Consumes: `typesOf`, `BASE_FIELDS`.
- Produces: `typesBlock(m: BrainManifest, set: TypeSet): string`. `agentsBlock(m)` keeps its signature and switches its rule text on `m.schema >= 2`.

- [ ] **Step 1: Write the failing tests.**
  - `agents-md.test.ts`, schema 2: the second `COMMON` rule reads `- Knowledge notes (note, decision, howto, person and this brain's custom types; see Note types) live in \`areas/<area>/\`, one level deep; notes without an area go to \`notes/\`; maps in \`maps/\`, projects in \`projects/\`, sources in \`sources/\`.` For schema 1, the block is byte-identical to the current snapshot.
  - `typesBlock` for a brain with `recipe.yaml`, `howto.yaml` and `types/howto.md` equals this exact text (types sorted by name; fields in base order, then built-in order, then file order):
    ````
    ## Note types (generated by brain-mesh for brain schema 2)

    Start a note with its type's frontmatter and the body of its template. Every type may also set `maps`, `project`, `sources` and `owner`.

    ### howto
    Steps to get something done. Lives in an area or `notes/`. Template: `brains/<id>/types/howto.md`.
    ```yaml
    type: howto
    summary:          # required, string
    updated:          # required, date
    owner:            # required, @user or @org/team
    estimated_time:   # string
    ```
    ````
    `<id>` is the brain id. Core templates are written as `.mesh/templates/notes/<t>.md`, and a custom type without a template says `Template: none (empty body).`. An enum field's comment lists its values (`# enum: italian, japanese, german, other`), and a required field says `required, ` first. Structural types are listed with their home from Decision 4. The block is placed by `replaceBlock(text, 'types', body, 'append')`.
  - `codeowners.test.ts`: on a schema-2 shared brain with `types/`, the output equals the same brain's output without `types/` (Decision 7).
  - The schema-1 baseline test from Task 1 Step 0 must still pass unchanged. Never update its snapshot in this chunk. If it fails, the generator change leaked into schema 1.
- [ ] **Step 2: Run** `npx vitest run test/unit/generate test/unit/doctor`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - In `agentsGenerator`, for schema ≥ 2, replace the `types` block in the result of the `agents` replacement.
  - Strip the frontmatter from every `templates/notes/*.md` (the body stays `# Title\n`).
  - In ingest step 5, replace the template line with: "Start new notes from the `Note types` section of the brain's `AGENTS.md`: its frontmatter for the type and the template it names. A brain without that section uses `.mesh/templates/notes/<type>.md` and the frontmatter `type`, `summary`, `updated`."
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS. Update render snapshots that contain the note templates.
- [ ] **Step 5: Commit:** `feat(generate): types block in AGENTS.md for schema 2, body-only note templates`.

### Task 5: Upgrading a brain on disk; new brains on schema 2

**Files:**
- Create: `src/types/upgrade.ts`, `src/brain/upgrade.ts`, `templates/brain/types-README.md`
- Modify: `src/render/brain.ts` (`personalManifest`, `sharedManifest`, `brainFiles`), `src/output.ts` (`TypeCollision: 'E_TYPE_COLLISION'`)
- Test: `test/unit/types/upgrade.test.ts`, `test/unit/render/brain.test.ts` (create it if missing)

**Interfaces:**
- Consumes: `BUILTIN_TYPES`, `parseDefinition`, `fixGenerated`, `loadWorkspace`.
- Produces:
  - `planBrainUpgrade(b: BrainModel, to: number, builtins = BUILTIN_TYPES): { ok: true; from: number; writes: Map<string, string | null> } | { ok: false; collisions: string[] }`. `writes` is brain-relative, and `null` means delete.
  - `withSchema(manifestText: string, n: number): string`, which replaces only the `schema:` line.
  - `upgradeBrainOnDisk(root: string, id: string, to = SUPPORTED_SCHEMA, o: { write: boolean }): Promise<{ from: number; to: number; files: string[] }>`. It throws `CliError(E_TYPE_COLLISION)`. It applies `writes`, reloads, runs `fixGenerated(ws, id)`, and returns the brain-relative files changed.

- [ ] **Step 1: Write the failing tests.**
  - 1→2 on a schema-1 fixture brain: writes are exactly `brain.yaml` (only the `schema:` line differs, and comments and `links_to` are kept) and `types/README.md` (equal to the template).
  - Already on 2: `writes` is empty.
  - A fake `builtins` table with a schema 3 where `howto` gains `estimated_time: string`, on a brain whose `howto.yaml` declares `estimated_time` as `string` with a comment above another field: the result is `howto.yaml` without that field and the comment kept. When it was the only field, `howto.yaml` maps to `null`.
  - The same fake table with `estimated_time: number` in the core: `ok: false`, with collision `types/howto.yaml: estimated_time is now a core field of kind number`.
  - `upgradeBrainOnDisk` on a temp copy: the `AGENTS.md` types block is written too, and `doctor` on the brain then reports no errors.
  - `brainFiles(sharedManifest(...))` contains `types/README.md`, has `schema: 2` in `brain.yaml`, and passes `runChecks` with no errors.
- [ ] **Step 2: Run** `npx vitest run test/unit/types/upgrade.test.ts test/unit/render`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `templates/brain/types-README.md` is exactly:
    ```
    # Note types

    Custom note types and type extensions for this brain. One `<name>.yaml` per type definition; a `<name>.md` next to it is the body template. A file named after note, decision, howto or person extends that built-in type. Rules: brain-mesh spec 5.9. To add a type, ask your agent to define one (define-type skill).
    ```
  - Manifests use `schema: SUPPORTED_SCHEMA`.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS. Fixture expectations that pinned `schema: 1` for new brains move to 2. Fixture brains on disk stay on 1.
- [ ] **Step 5: Commit:** `feat(brain): brain upgrade to schema 2, new brains start on schema 2`.

### Task 6: `brain upgrade <id>`

**Files:**
- Modify: `src/commands/brain.ts`, `src/commands/index.ts`, `src/commands/commit.ts` (export `commitDirect`)
- Test: `test/unit/commands/brain.test.ts`

**Interfaces:**
- Consumes: `upgradeBrainOnDisk`, `contributePr`, `commitDirect`, `assertGate`, `brainChanges`.
- Produces: `brainUpgradeCommand(deps: { host: Host }): CommandDef`, named `brain upgrade`, with argument `<id>` and options `--to <schema>` and `--dry-run`. Data: `{ id: string; from: number; to: number; upgraded: boolean; files: string[]; route: 'direct' | 'pr' | null; pr: { number: number; url: string } | null; dryRun: boolean }`.

- [ ] **Step 1: Write the failing tests,** using the existing host fake and local bare remotes:
  - Unpublished schema-1 brain: one direct commit with message `Upgrade brain schema from 1 to 2`, and `doctor` is clean afterwards.
  - Published brain: a PR whose body is Decision 11's text, with the clone back on its default branch.
  - `--dry-run` lists `files` and changes nothing (`git status` is empty).
  - `personal` gives `E_USAGE`; a read mount gives `E_READ_ONLY`.
  - An uncommitted note in the brain gives `E_MOUNT_DIRTY`, and the `git status` output is unchanged (Review Focus).
  - Already on 2: `upgraded: false`, and no commit.
  - `--to 3` gives `E_USAGE`: "this core supports brain schema up to 2".
- [ ] **Step 2: Run** `npx vitest run test/unit/commands/brain.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Check the mount and dirtiness first, then `upgradeBrainOnDisk`, then `assertGate`, then the route used by `commit`. The text output is `Upgraded <id> from schema <from> to <to>: <PR url | direct commit sha>.`
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(cli): brain upgrade <id>`.

### Task 7: `upgrade` moves the personal brain; info findings

**Files:**
- Modify: `src/commands/upgrade.ts`, `src/doctor/codes.ts` (`Severity` gains `'info'`, plus a new code `brain-upgrade-available`), `src/doctor/checks/workspace.ts`, `src/commands/doctor.ts`, `docs/doctor-checks.md`
- Test: `test/unit/commands/upgrade.test.ts`, `test/unit/commands/doctor.test.ts`, `test/unit/doctor/checks.test.ts`

**Interfaces:**
- Consumes: `upgradeBrainOnDisk`, `commitPaths`.
- Produces: `UpgradeData.brainUpgrade` (Decision 13). Finding `brain-upgrade-available` (info): "A shared brain is on an older schema than this core supports; brain-mesh brain upgrade <id> moves it." It's reported for `contribute` mounts and unpublished brains only, never for `read` mounts or the personal brain.

- [ ] **Step 1: Write the failing tests.**
  - `upgrade` on a workspace whose personal brain is on schema 1 makes two commits: the workspace commit, then `Upgrade personal brain schema from 1 to 2`, which touches only `brains/personal/` paths. `data.brainUpgrade` is `{from:1,to:2}`.
  - `--dry-run` reports the same `brainUpgrade` and writes nothing.
  - A second `upgrade` gives `brainUpgrade: null`.
  - `doctor` on `workspace-full` (contribute mount on schema 1) reports `brain-upgrade-available` with severity `info` and exits 0. The read mount `brain-handbook` gets no such finding.
  - The text output shows the severity as `info`.
- [ ] **Step 2: Run** `npx vitest run test/unit/commands test/unit/doctor`. Expected: FAIL.
- [ ] **Step 3: Implement.** The exit code counts only `error`, as it does today. Regenerate `docs/doctor-checks.md`, and change its intro sentence to: "An error makes `doctor` exit with 1; warnings and info never do."
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat: upgrade moves the personal brain to schema 2; info findings`.

### Task 8: The define-type skill, contribute rules, scenarios

**Files:**
- Create: `skills/define-type/SKILL.md`
- Modify: `skills/contribute/SKILL.md`, `skills/ingest/SKILL.md`, `docs/scenarios.md`, `test/fixtures/core/skills` only if the skills tests list core skills by name
- Test: `test/unit/skills/*.test.ts` (the existing skill-format tests run on the new skill)

**Interfaces:**
- Consumes: CLI commands `doctor <id> --fix --json`, `commit <id>`, `brain upgrade <id>`, and the `Note types` section of each brain's `AGENTS.md`.

- [ ] **Step 1: Write the skill.** Frontmatter `name: define-type`. Its description: "Decide with the user whether a new note type is needed in a brain, and write its type definition and body template (spec 5.9). Use when the user wants a new kind of note (recipes, meeting notes, books), asks to add fields to howto, decision, note or person notes, or a note can't be shared because the target brain lacks its type." The body has the five steps of spec 5.9 "define-type skill" in order:
  - The challenge step names the three alternatives: a map, an existing type, a type extension.
  - The draft step shows `types/<name>.yaml` and `types/<name>.md` before writing.
  - The write step runs `{{cli}} doctor <id> --fix --json` and then, for the personal brain, `{{cli}} commit -m "<why>" --json`; for a shared brain, it hands over to the contribute skill.
  - On schema 1, it offers `{{cli}} brain upgrade <id> --json` (shared) or `{{cli}} upgrade --json` (personal) first.
- [ ] **Step 2: Add the rules for writing into another brain** to contribute and ingest. Before proposing a note for a target brain, compare its frontmatter with that brain's `Note types` section, and act on spec 5.9's four cases word for word. Never map a type without the user choosing to. "Share" copies by default.
- [ ] **Step 3: Add scenarios to `docs/scenarios.md`.**
  - **T1:** define a recipe type in the personal brain.
  - **T2:** share a recipe into a schema-2 shared brain that lacks the type. Expect three choices; nothing is mapped silently.
  - **T3:** `brain upgrade` on a schema-1 unpublished brain.
  - Each scenario has a prompt and expected outcomes in the format of the existing ones.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(skills): define-type skill and type rules when writing into a brain`.

### Task 9: The real check (stop for Ramon)

- [ ] **Step 1:** Run `npm run build`, pack, and run scenarios T1–T3 plus U1 from `docs/scenarios.md` on Claude Code against the packed version. Log the run in the file's run log.
- [ ] **Step 2:** Stop and report the results to Ramon, including the full `doctor --json` output of the T2 target brain. Don't release.
