# Chunk 20: Schema 3 and the `links` kind — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Brains on schema 3 have typed relations: a `links` field kind, four core relations on the knowledge types, relation targets checked like links and counted in `links_to`, and a brain upgrade from schema 2 to 3.

**Architecture:**
- **Relations live in the type tables.** `BUILTIN_TYPES[3]` is a copy of schema 1/2 in which note, decision and howto carry the four relation fields. `resolveTypes` adds the same fields to custom types on schema 3. Every consumer (doctor, generators, upgrade) keeps reading a `TypeSet`.
- **Checks reuse what exists.** `links` values go through `checkFields` (shape) and `linkFields` → `linkChecks` (targets), with the existing finding codes. Chunk 20 adds no finding code.
- **Generated content changes only for schema 3.** The `AGENTS.md` rules and types block mention relations, and `links_to` counts relation and `link` field targets, but only when `schema >= 3`. Schema 1 and 2 brains stay byte-identical (ADR 0001).
- **Upgrade.** `planBrainUpgrade` learns two rules: a brain `link` field named like a core relation is compatible with the core `links` field, and custom types are checked for relation names too.

**Tech Stack:** TypeScript ESM, Node ≥22.12, commander, zod 4, yaml, Vitest.

**Spec:** `docs/spec.md` §5.10 (*Core relations*, *Brain relations*, the first two *Rules* bullets, the last paragraph), §5.9 (kinds, *Schema versions*, *Brain upgrade* step 1), §5.3 (optional frontmatter). ADRs 0001, 0004, 0005. Breakdown: [v2 chunk 20](../../plan/v2-breakdown.md).

## Global Constraints

- Spec 5.9: `links` is "a list of such paths; a single path counts as a one-item list. A field of kind `link` or `links` is a relation."
- Spec 5.10: the core relations are exactly `supersedes`, `depends_on`, `applies_to`, `part_of`, kind `links`, optional, on "note, decision, howto and every custom type". Not on area, map, project, source or person.
- Spec 5.10: "Like every base field, a type definition can't redeclare them, and an extension can make one required."
- Spec 5.9: on the way to schema 3, "a brain field of kind `link` with a core relation's name also counts as the same kind: existing values stay valid … and no note files change."
- Spec 5.10: relation targets "follow the link rules of 6" and "count for `links_to` like body links".
- ADR 0001 / spec 5.9: generated content depends only on the schema and the brain's own files. Schema 1 and 2 output must not change: `test/unit/render/__snapshots__/schema2-shared-brain.txt` and `test/unit/doctor/__snapshots__/schema1-baseline.json` stay as they are.
- Error codes are `E_*`, warnings `W_*` (`src/output.ts`); finding codes in `src/doctor/codes.ts` are stable.
- Bash heredocs mangle backslashes in this repo's tooling. Write files with the editor tool, and never run `npx prettier`.

## Decisions

1. **`RELATION_FIELDS`** is a new export of `src/types/builtin.ts`: `['supersedes', 'depends_on', 'applies_to', 'part_of']`, in that order. Order matters: the `AGENTS.md` text lists them this way.
2. **`SCHEMA_3`** is a copy of `SCHEMA_1` in which note, decision and howto get `fields: { supersedes, depends_on, applies_to, part_of }`, each `{ kind: 'links', required: false }`. `BUILTIN_TYPES` becomes `{ 1: SCHEMA_1, 2: SCHEMA_1, 3: SCHEMA_3 }`. `SUPPORTED_SCHEMA` becomes 3, so `brain new`, `init` and the personal brain's `upgrade` move to schema 3.
3. **Custom types on schema 3** get the four relation fields added by `resolveTypes`, after their declared ones. Declaring one is `type-definition-invalid` with the message `field <name> is a core relation of every knowledge type and cannot be declared by a custom type`.
4. **Extensions on schema 3:** naming a relation without `kind` and with `required: true` makes it required. Naming it with a `kind` is `type-definition-invalid`: `field <name> is a core relation; an extension can only set required: true on it, without a kind`. A person extension may declare a field called `supersedes`. That is a brain relation of person, not a core one, because person has no core relations.
5. **`links` before schema 3:** `parseDefinition` accepts `kind: links` everywhere, and `resolveTypes` rejects it in a brain below schema 3 with `field <name>: kind links needs brain schema 3`. The unknown-kind message lists `links` as well: `use string, number, boolean, date, list, enum, link or links`.
6. **Value shape (`checkFields`):** a `links` value is valid when it is a string or a list of strings, and each string, after cutting a `#fragment`, ends in `.md`. Otherwise the field is `field-invalid` with `<field> must be a relative path to a .md note or a list of them`. `null` or an empty list counts as absent. `link` keeps its current rule (any string), so schema 2 findings don't change.
7. **`linkFields`** returns one `{ field, value }` per path: one for a `link`, and one per list element (or the single string) for a `links`. Order: fields in type order, then values in file order. `linkChecks` needs no change.
8. **`links_to` (schema ≥ 3 only):** `linksToFor` also counts the targets of the note's `link` and `links` fields when `b.manifest.schema >= 3`. For schema 1 and 2 it keeps reading body links only, because counting `link` fields there would change their generated `brain.yaml` (ADR 0001).
9. **`AGENTS.md` on schema 3** (exact copy):
   - The rules gain, after `PLACEMENT_2`: `- Relations are frontmatter lists of relative links to other notes: \`supersedes\`, \`depends_on\`, \`applies_to\`, \`part_of\`. Store them on the note they start from only; propose them with a one-line reason, never add them unasked.`
   - The types block's intro sentence becomes, for schema 3: `Start a note with its type's frontmatter and the body of its template. Every type may also set \`maps\`, \`project\`, \`sources\` and \`owner\`; knowledge types may also set the relations \`supersedes\`, \`depends_on\`, \`applies_to\` and \`part_of\` (each a list of relative links).`
   - `skeleton` lists a relation field only when it is required, as it already does for base fields. The kind comment for `links` is `links`.
10. **Upgrade (`planBrainUpgrade`):**
    - For a built-in type, a declared field is compatible with the core field when the kinds are equal, or when the declared kind is `link` and the core kind is `links`.
    - For every other `types/<name>.yaml` (custom types), when `to >= 3`: a declared field with a relation name and kind `link` or `links` is dropped; any other kind is a collision `types/<name>.yaml: <field> is now a core relation of kind links`.
    - Dropping reuses `dropFields`. A custom type's file is never deleted: it keeps its `description`.

## Review Focus

1. **A schema-2 brain with a `link` field and a cross-brain body link** generates the same `AGENTS.md` and `links_to` under the new core. Pinned in Task 1, Step 0.
2. **`supersedes: old-note.md` written as a single string** is valid, link-checked, and counted in `links_to`. Tested in Tasks 2 and 4.
3. **`supersedes:` with no value (YAML null) or `[]`** gives no finding. Tested in Task 2.
4. **A custom type that declared `supersedes: { kind: link }` on schema 2**, with notes that use it, upgrades without touching the notes, and those notes are valid on schema 3. Tested in Task 5.
5. **A relation pointing into the personal brain from a shared brain** is `link-shared-to-personal` and is left out of `links_to`. Tested in Task 4.

---

### Task 1: Pin schema 2 output, add the `links` kind

**Files:**
- Create: `test/unit/doctor/schema2-baseline.test.ts`
- Modify: `src/types/model.ts`, `src/types/definition.ts`, `src/types/validate.ts`, `src/types/resolve.ts`, `src/generate/agents-md.ts` (`KIND_COMMENT` only)
- Test: `test/unit/types/definition.test.ts`, `test/unit/types/validate.test.ts`, `test/unit/types/resolve.test.ts`

**Interfaces:**
- Produces: `FieldKind` gains `'links'`. `linkFields(fm, t): { field: string; value: string }[]` returns one entry per path (Decision 7). `checkFields` handles `links` (Decision 6).

- [ ] **Step 0: Pin schema 2 before changing anything.** In `schema2-baseline.test.ts`, start from `fullWorkspace()`:
  - Set `brains/brain-team-platform/brain.yaml` to `schema: 2`.
  - Write `types/runbook.yaml` (`description: A runbook.`, `fields: { service: { kind: link }, supersedes: { kind: link } }`).
  - Write `areas/ci/restart-runners.md` of type `runbook` with `service: runner-pools.md` and the body link `[Release process](../../../brain-handbook/areas/engineering/release-process.md)`.
  - In the test setup, write every file `planGenerated` plans (the same thing `doctor --fix` does). Then assert two snapshots: the error and warning findings (`toMatchFileSnapshot('__snapshots__/schema2-baseline.json')`) and the generated `AGENTS.md` plus `brain.yaml` text (`__snapshots__/schema2-baseline-generated.txt`).
  - Run with `-u` on unchanged code, check it passes, and commit: `test: pin doctor and generated output for a schema-2 brain`.
- [ ] **Step 1: Write the failing tests.**
  - `definition.test.ts`: `kind: links` parses. The unknown-kind message ends with `use string, number, boolean, date, list, enum, link or links`.
  - `validate.test.ts`, for a type with `rel: { kind: 'links', required: false }`:
    - `'a.md'`, `['a.md', '../b/c.md#part']`, `null` and `[]` give no problem.
    - `'a.txt'`, `['a.md', 3]`, `{ x: 1 }` and `'[[a]]'` each give `field-invalid` with message `rel must be a relative path to a .md note or a list of them`.
    - `linkFields` gives `[{field:'rel',value:'a.md'}]` for the string, and two entries in order for the list.
    - A `link` field with `'a.txt'` still gives no problem (unchanged rule).
  - `resolve.test.ts`: a schema-2 custom type with `x: { kind: links }` gives `type-definition-invalid` with `field x: kind links needs brain schema 3`. The same file on schema 3 resolves (pass a test table with key 3 equal to schema 1, since Task 2 adds the real one).
- [ ] **Step 2: Run** `npx vitest run test/unit/types`. Expected: FAIL.
- [ ] **Step 3: Implement** Decisions 5–7, plus `links: 'links'` in `KIND_COMMENT`.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS, both baseline snapshots unchanged.
- [ ] **Step 5: Commit:** `feat(types): links field kind for schema 3`

### Task 2: Schema 3 tables and the core relations

**Files:**
- Modify: `src/types/builtin.ts`, `src/types/resolve.ts`, `src/schemas/brain.ts`
- Test: `test/unit/types/resolve.test.ts`, plus every test that pins `SUPPORTED_SCHEMA` or a new brain's `schema: 2` (`test/unit/render/brain.test.ts`, `test/unit/commands/brain.test.ts`, `test/unit/commands/upgrade.test.ts`, `test/unit/commands/doctor.test.ts`, `test/unit/generate/ci-workflow.test.ts`, `test/unit/generate/codeowners.test.ts`)

**Interfaces:**
- Consumes: `links` kind (Task 1).
- Produces: `RELATION_FIELDS: readonly string[]` (Decision 1); `BUILTIN_TYPES[3]`; `SUPPORTED_SCHEMA = 3`.

- [ ] **Step 1: Write the failing tests** in `resolve.test.ts`:
  - `schema 3 adds relations to knowledge types`: note, decision and howto each have exactly the four relation fields `{kind:'links', required:false}`. area, map, project, source and person have none. Schema 1 and 2 built-ins are unchanged (deep-equal to before).
  - `custom types get the relations`: the spec's `recipe.yaml` on schema 3 has its four declared fields followed by the four relations.
  - `a custom type cannot declare a relation`: `supersedes: { kind: links }` in a custom type gives the message of Decision 3.
  - `an extension can require a relation`: `types/decision.yaml` with `supersedes: { required: true }` gives `required: true`. The same with `kind: links` gives the message of Decision 4.
  - `person keeps its own supersedes`: a personal brain's `types/person.yaml` with `supersedes: { kind: link }` resolves, kind `link`.
- [ ] **Step 2: Run** `npx vitest run test/unit/types/resolve.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** Decisions 1–4. Set `SUPPORTED_SCHEMA = 3`.
- [ ] **Step 4: Run** `npx vitest run`. Expected: failures only where a test pins schema 2 for a *new* brain or the supported schema. Update those assertions to 3, but leave the two baseline tests and `schema2-shared-brain.test.ts` untouched: they pass an explicit schema 2. Run again: PASS.
- [ ] **Step 5: Commit:** `feat(types): schema 3 with the core relations`

### Task 3: `AGENTS.md` rules and types block on schema 3

**Files:**
- Modify: `src/generate/agents-md.ts`
- Create: `test/unit/render/schema3-shared-brain.test.ts` (snapshot `__snapshots__/schema3-shared-brain.txt`)
- Test: `test/unit/generate/agents-md.test.ts`

**Interfaces:**
- Consumes: `RELATION_FIELDS` (Task 2).

- [ ] **Step 1: Write the failing tests.**
  - `agents-md.test.ts`: on schema 3, `agentsBlock` contains the relation rule of Decision 9 right after the placement rule. On schema 2 it does not.
  - `typesBlock` on schema 3 has the new intro sentence. Its `note` skeleton has no relation lines, while a decision extension that requires `supersedes` shows `supersedes:` with `# required, links`.
  - `schema3-shared-brain.test.ts`: the same as the schema-2 test, with `schema: 3`, snapshotted.
- [ ] **Step 2: Run** `npx vitest run test/unit/generate/agents-md.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** Decision 9, switching on `m.schema >= 3`. `skeleton` treats `RELATION_FIELDS` like `BASE_FIELDS.slice(3)`: listed only when required.
- [ ] **Step 4: Run** the file, then the schema-3 snapshot with `-u` once, reading the snapshot to check the copy. Then `npx vitest run`. Expected: PASS, and `schema2-shared-brain.txt` unchanged.
- [ ] **Step 5: Commit:** `feat(generate): relations in AGENTS.md for schema 3`

### Task 4: Relation targets count for `links_to`

**Files:**
- Modify: `src/generate/links-to.ts`
- Test: `test/unit/generate/links-to.test.ts`, `test/unit/doctor/checks.test.ts` (new `CASES`)

**Interfaces:**
- Consumes: `linkFields` (Task 1), `typesOf`, `noteType` (`src/types/brain-types.ts`).

- [ ] **Step 1: Write the failing tests.**
  - `links-to.test.ts`, on a schema-3 shared brain:
    - A decision with `applies_to: ../../../brain-handbook/areas/x/y.md` (single string) lists `brain-handbook`.
    - A list with two brains lists both, sorted.
    - A relation into `personal` is not listed.
    - The same notes on schema 2 list nothing from frontmatter.
  - `checks.test.ts` `CASES`, on schema 3:
    - A relation to a missing note gives `link-broken`.
    - A relation into an unmounted brain gives `link-unmounted`.
    - A shared → personal relation gives `link-shared-to-personal`.
    - `supersedes: old.md` where `old.md` exists gives nothing.
    - `supersedes:` with no value gives nothing.
    - `supersedes: old.txt` gives `field-invalid`.
- [ ] **Step 2: Run** `npx vitest run test/unit/generate/links-to.test.ts test/unit/doctor/checks.test.ts`. Expected: the `links_to` cases FAIL. The `CASES` may already pass through Task 1; keep them as pins.
- [ ] **Step 3: Implement** Decision 8 in `linksToFor`: when `b.manifest?.schema >= 3`, add `linkFields(note.frontmatter, type)` values to the loop over `note.links`, with the same resolve and filter.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS, baselines unchanged.
- [ ] **Step 5: Commit:** `feat(generate): relation targets count for links_to on schema 3`

### Task 5: Brain upgrade from schema 2 to 3

**Files:**
- Modify: `src/types/upgrade.ts`
- Test: `test/unit/types/upgrade.test.ts`, `test/unit/commands/type-collision.test.ts`, `test/unit/commands/brain.test.ts`

**Interfaces:**
- Consumes: `RELATION_FIELDS`, `BUILTIN_TYPES[3]` (Task 2); `dropFields` (existing).

- [ ] **Step 1: Write the failing tests** in `upgrade.test.ts`, each with a schema-2 brain and `to = 3` against the real `BUILTIN_TYPES`:
  - `types/decision.yaml` with `supersedes: { kind: link }` and `reviewed_by: { kind: string }`: `supersedes` is dropped and `reviewed_by` kept.
  - `types/decision.yaml` with only `supersedes: { kind: links }`: the file is deleted (`null`).
  - `types/decision.yaml` with `supersedes: { kind: string }`: collision `types/decision.yaml: supersedes is now a core field of kind links`.
  - Custom `types/runbook.yaml` with `supersedes: { kind: link }`: dropped, and the file is kept with its description.
  - Custom `types/runbook.yaml` with `depends_on: { kind: list }`: collision `types/runbook.yaml: depends_on is now a core relation of kind links`.
  - A personal brain's `types/person.yaml` with `supersedes: { kind: link }`: unchanged.
  - **Review Focus 4:** after `upgradeBrainOnDisk` on a fixture brain whose custom type declared `supersedes: { kind: link }` and whose note has `supersedes: old.md`, `runChecks` gives no finding for the note, and the note's text is byte-identical.
- [ ] **Step 2: Run** `npx vitest run test/unit/types/upgrade.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** Decision 10 in `planBrainUpgrade`.
- [ ] **Step 4: Run** `npx vitest run`, then `npm run typecheck`. Expected: PASS. In `type-collision.test.ts`, add one CLI case: `brain upgrade` on a brain with the `depends_on: { kind: list }` collision fails with `E_TYPE_COLLISION` and the message above.
- [ ] **Step 5: Commit:** `feat(upgrade): schema 2 to 3 keeps link relations, refuses other kinds`

### Task 6: Docs and the live check (stop for Ramon)

**Files:**
- Modify: `docs/plan/v2-breakdown.md` (chunk 20 status), `README.md` (only if something it says is now wrong), `docs/getting-started.md` (only if it names schema 2 for new brains)

- [ ] **Step 1:** Grep `README.md` and `docs/getting-started.md` for `schema 2` and for new-brain wording, and fix what is now wrong. Chunk 20 adds no command, so the *Commands* table stays as it is. The PR description says the README was checked.
- [ ] **Step 2:** Run `node scripts/bench-search.mjs 5000 3` after `npm run build`. `search` must stay well under the 2 s of ADR 0006; note the numbers in the PR.
- [ ] **Step 3:** Add the chunk 20 status line to the breakdown, with any deferred minors from the reviews listed under *Deferred minors from chunk 20*. Commit: `docs: chunk 20 status`.
- [ ] **Step 4: Stop for Ramon.** The live check is his: on a copy of a real shared brain on schema 2, run `brain upgrade <id>` with a build of this branch. Check the PR diff (schema line, dropped fields, regenerated `AGENTS.md`), then add one `supersedes` to a decision and run `doctor`. Report the result in the PR; chunk 20's done-when depends on it.
