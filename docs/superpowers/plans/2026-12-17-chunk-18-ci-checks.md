# Chunk 18: CI checks for shared brains Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A shared brain's pull request runs `doctor` (which includes the deterministic people-policy check) in GitHub Actions, and a `doctor` error fails the check. Fold in the minors that would make that check noisy or misleading.

**Architecture:** `doctor --ci` checks the brain repo at the current folder, with no workspace. A new `loadBrainRepo` places that brain at a virtual `brains/<id>`, so every existing check runs on it unchanged, and the command reports paths relative to the repo. The workflow file `.github/workflows/brain-mesh.yml` is a new generated file of shared brains on schema 2 and up (`ci-workflow-outdated`, fixable). `brain new` writes it, `brain upgrade` 1 → 2 adds it, and any contributor's `doctor --fix` adds it to existing schema-2 brains inside their next PR (ADR 0001). The workflow is a thin wrapper: install the CLI outside the checkout, run `brain-mesh doctor --ci`.

**Tech Stack:** TypeScript/ESM on Node 22, commander, `yaml`, zod, Vitest, GitHub Actions.

**Spec:** [spec 9.4](../../spec.md#94-git-hosts) ("CI checks: checks stay CLI commands; CI files are thin wrappers"), [spec 5.6](../../spec.md#56-people-notes) (the deterministic people-policy check is `person-key-not-allowed` in `doctor`), [breakdown row 18](../../plan/v1-breakdown.md#chunks), ADR [0001](../../adr/0001-generated-moc-lists-travel-in-each-pr.md) and [0003](../../adr/0003-code-in-workspaces-never-in-brains.md).

## Decisions

No separate design doc exists for this chunk; these are the choices this plan makes. Review them first.

1. **`doctor --ci`, not auto-detection.** Without `--ci`, `doctor` still needs `mesh.yaml`. `--ci` takes no `[brain]` argument and no `--fix` (each is `E_USAGE`), and it runs no host checks (it adds a `W_NETWORK_SKIPPED` warning naming `--ci`). Reason: the Actions `GITHUB_TOKEN` cannot read org teams, so owner checks would fail every PR. Contributors still run the owner checks locally before their PR.
2. **The brain id in `--ci` is the folder name** (`basename(cwd)`). In Actions, the checkout folder is the repo name, so the existing `brain-id-mismatch` check compares `brain.yaml`'s id with the repo name for free. Without `brain.yaml` in the folder, `--ci` fails with `E_NOT_A_BRAIN`.
3. **The workflow installs `brain-mesh-ai-workspace@latest`.** The file has no version in it, so it depends on nothing but the schema (ADR 0001): contributors on different core versions never churn it. The cost: a new core release with a new error check can fail a brain's next PR until the brain is fixed. `requires` is not checked in `--ci` (no workspace pin to compare).
4. **Generated, whole-file, schema 2 and up, shared brains only.** Schema-1 brains are left alone, so the schema-1 baseline does not move. A hand edit is overwritten by `--fix`; the header says to put other checks in another workflow file. ADR 0003 holds: the file runs on GitHub's runners, never on a reader's machine, and it is not an executable extension.
5. **What `brain-mesh` cannot do.** Making the check required is a branch-protection setting of the brain repo. The docs tell the owner how; the CLI does not change host settings. A PR that edits the workflow runs its own edited copy (a GitHub `pull_request` property). The defence is the brain owner's `CODEOWNERS` review, plus `ci-workflow-outdated` on every later PR.
6. **The agent half of the people-policy check stays local.** The people-policy reviewer is an agent, and CI runs only deterministic checks.

Minors folded in (ticked in the breakdowns in Task 8):

- Chunk 14:
  - An unreadable `types/x.yaml` gives a spurious orphan-template warning.
  - A brain without a readable `brain.yaml` that has `types/` gets `types-schema-too-old`.
  - A field named `kind` gets "unknown kind".
  - A stray `types` block in a schema-1 `AGENTS.md` is not flagged.
  - The `FieldSpec`, type-lookup and cast duplication.
  - The BOM literal in `definition.ts`.
- v0:
  - The BOM literals in `src/brain/frontmatter.ts` and `src/doctor/checks/safety.ts` (chunk 3).
  - `conflict-markers` is never fixable (chunk 4).

Left out on purpose:
- "Passing both `types/sub` and `types/sub/x.yaml`": `typesOf` never passes both, so doctor can't reach it.
- The types-block wording: it would churn every schema-2 `AGENTS.md`.
- The secret-team message: `--ci` runs no owner checks.

## Global Constraints

- Branch `chunk-18-ci-checks` (created from `origin/main` at `cb32faa`); one PR to `main` (AGENTS.md). Never merge or enable auto-merge.
- Small commits with `feat:`, `fix:`, `refactor:`, `test:`, `docs:` prefixes, each ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `npm run typecheck` and `npx vitest run` green before the push. Files keep LF endings, and a small edit must not show as a whole-file rewrite in `git diff --stat`.
- Finding codes are stable. New code: `ci-workflow-outdated` (error, fixable). `docs/doctor-checks.md` is generated from `src/doctor/codes.ts`; regenerate it, never hand-edit.
- Generated output depends only on the brain's `schema` and content, never on the core version (ADR 0001).
- The schema-1 baseline (`test/unit/doctor/schema1-baseline.test.ts` and its snapshot) must not change. If it does, the change is wrong.
- Bug fixes are test-first: write the test, watch it fail, then fix.
- Write a BOM as `'﻿'` in source, never as the literal character.

## Review Focus

1. **A brain repo checkout with a `.github/` folder of its own** (other workflows, `dependabot.yml`). `--ci` must not flag them: dot folders are safety-checked only. (Task 6 test: "other files under .github pass".)
2. **A PR that adds a person note with a disallowed key.** `--ci` must exit 1 with `person-key-not-allowed` at the repo-relative path. This is the people-policy half of the done-when. (Task 6 test: "a disallowed person key fails".)
3. **A link into another brain** (normal in a shared brain with `links_to`). In `--ci` it must stay a `link-unmounted` warning, never an error. (Task 6 test: "a link into another brain is only a warning".)
4. **A CRLF checkout** (`core.autocrlf` on a Windows runner, or a brain with CRLF files). The generated workflow must compare equal, and `--fix` keeps the file's line endings, as the other generators do through `withEol`. (Task 5 test: "a CRLF workflow is up to date".)
5. **A folder that isn't a brain** (wrong `working-directory`, or a PR that deletes `brain.yaml`). `--ci` must exit non-zero with a clear message, never pass with "no problems". (Task 6 test: "no brain.yaml is E_NOT_A_BRAIN".)

---

### Task 1: `types/` findings without noise (chunk 14 minors)

**Files:**
- Modify: `src/types/resolve.ts` (`resolveTypes`, the `typesEntries` loop and the orphan loop), `src/types/brain-types.ts` (`typesOf`), `src/types/definition.ts` (the `kind` issue around line 35), `src/generate/agents-md.ts` (`agentsGenerator`), `src/generate/blocks.ts`
- Test: `test/unit/types/resolve.test.ts`, `test/unit/types/brain-types.test.ts`, `test/unit/types/definition.test.ts` (new, if no definition test exists), `test/unit/generate/agents-md.test.ts`, `test/unit/generate/blocks.test.ts`

**Interfaces:**
- Produces: `removeBlock(text: string, name: string): BlockResult` in `src/generate/blocks.ts`. It removes the block `name` with its markers and the blank line that `replaceBlock(…, 'append')` put before it, and returns `{ ok: true, text }` unchanged when there is no such block. It refuses, like `replaceBlock`, when a conflict hunk crosses the block.

- [ ] **Step 1: Write the failing tests**

```ts
// resolve.test.ts
it('an unreadable definition does not orphan its template', () => {
  const set = resolveTypes({ schema: 2, brainType: 'shared', typeFiles: new Map(), typesEntries: ['types/recipe.md', 'types/recipe.yaml'] });
  expect(set.problems.map((p) => p.code)).not.toContain('type-template-orphan');
});
// brain-types.test.ts: a model with manifest null, manifestError 'brain.yaml is missing', files ['types/x.yaml']
it('a brain without a readable manifest gets no types-schema-too-old', () =>
  expect(typesOf(model).problems.map((p) => p.code)).not.toContain('types-schema-too-old'));
// definition test
it('a field named kind that is not a mapping gets the field message, not unknown kind', () => {
  const r = parseDefinition('fields:\n  kind: 5\n', { extension: false });
  expect(r.ok).toBe(false);
  expect(r.ok ? '' : r.message).not.toMatch(/unknown kind/);
});
it('an unknown kind on a field named kind still says unknown kind', () => {
  const r = parseDefinition('fields:\n  kind:\n    kind: colour\n', { extension: false });
  expect(r.ok ? '' : r.message).toMatch(/unknown kind colour/);
});
// agents-md.test.ts
it('removes a stray types block from a schema-1 AGENTS.md', () => {
  // AGENTS.md text = the schema-1 agents block + '\n<!-- brain-mesh:types -->\nx\n<!-- /brain-mesh:types -->\n'
  // expect the planned next to equal the plain schema-1 output, and the code to be agents-md-outdated
});
// blocks.test.ts
it('removeBlock leaves text without the block alone', () => expect(removeBlock('a\n', 'types')).toEqual({ ok: true, text: 'a\n' }));
```

Use the marker syntax that `replaceBlock` writes; copy it from `blocks.ts` rather than retyping it.

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run test/unit/types test/unit/generate`
Expected: the five new tests FAIL; the rest pass.

- [ ] **Step 3: Fix**

- `resolveTypes`: in the `typesEntries` loop, record the name of every `<name>.yaml` entry in a `declared` set. The orphan check becomes `!defined.has(name) && !declared.has(name)`.
- `typesOf`: when `b.manifest === null`, drop `types-schema-too-old` from `problems`. `manifest-invalid` already reports the brain.
- `parseDefinition`: say "unknown kind" only when the issue path is `['fields', <name>, 'kind']` (length 3).
- `agentsGenerator`: on schema < 2, run `removeBlock(result.text, 'types')`.

- [ ] **Step 4: Run the tests and the schema-1 baseline**

Run: `npx vitest run test/unit/types test/unit/generate test/unit/doctor`
Expected: PASS, with the baseline snapshot unchanged.

- [ ] **Step 5: Commit**

```bash
git add src/types src/generate test/unit/types test/unit/generate
git commit -m "fix: types/ findings no longer report an unreadable definition, a missing manifest or a field named kind wrongly; schema 1 drops a stray types block"
```

### Task 2: A conflict that `--fix` heals is fixable (v0 chunk 4 minor)

**Files:**
- Modify: `src/doctor/finding.ts` (`finding`), `src/doctor/checks/conflicts.ts`
- Test: `test/unit/doctor/checks.test.ts`

**Interfaces:**
- Produces: `finding(code, f: { brain; path; line?; message; fixable?: boolean })`. An explicit `fixable` overrides `isFixable(code)`; leave it out and nothing changes.

- [ ] **Step 1: Write the failing tests**

```ts
it('a conflict inside a generated MOC block is fixable', async () => {
  // a shared contribute brain whose notes/README.md has a conflict hunk only inside its moc block
  const f = runChecks(ws).find((x) => x.code === 'conflict-markers')!;
  expect(f.fixable).toBe(true);
  expect(f.message).toMatch(/doctor --fix/);
});
it('a conflict in curated text is not fixable', async () => {
  // the same brain with the hunk outside any block
  expect(runChecks(ws).find((x) => x.code === 'conflict-markers')!.fixable).toBe(false);
});
it('a links_to-only conflict in brain.yaml is fixable', async () => { /* … */ });
```

- [ ] **Step 2: Run them and watch the first and third fail**

Run: `npx vitest run test/unit/doctor/checks.test.ts -t conflict`

- [ ] **Step 3: Implement**

In `conflictChecks`, build `healed = new Map(planGenerated(ws).files.map((f) => [f.path, f.next]))`. A finding is fixable when `healed.get(path)` exists and `conflictHunks(next)` is empty. A fixable finding's message is `unresolved merge-conflict markers in generated content; run brain-mesh doctor --fix`. The `CHECKS` entry stays without `fixable` (the docs table describes the code; `--fix` only heals some).

- [ ] **Step 4: Run `npx vitest run test/unit/doctor test/unit/commands/doctor-fix.test.ts`**

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git commit -am "fix: conflict-markers is fixable when doctor --fix heals the file"
```

### Task 3: Small cleanups in the type and doctor code (chunk 3 and 14 minors)

There is no behaviour change, so the existing tests are the check.

**Files:**
- Modify: `src/types/definition.ts:27`, `src/brain/frontmatter.ts:15`, `src/doctor/checks/safety.ts:37` (BOM literal to `'﻿'`)
- Modify: `src/types/resolve.ts`: one `fieldSpec(d: Declared & { kind: FieldSpec['kind'] }): FieldSpec` used by `customFields` and `extendFields`
- Modify: `src/doctor/checks/links.ts`, `src/doctor/checks/frontmatter.ts`: one `noteType(types: TypeSet['types'], note: NoteModel): NoteType | undefined` in `src/types/brain-types.ts`. Remove the cast in `links.ts` by typing the merged list as `{ url: string; line?: number }[]`.

- [ ] **Step 1: Make the edits**
- [ ] **Step 2: Check no BOM literal is left**

Run: `grep -rlP '\x{FEFF}' src`
Expected: no output.

- [ ] **Step 3: Run `npm run typecheck && npx vitest run test/unit`**

Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git commit -am "refactor: write BOMs as escapes and share the field-spec and note-type helpers"
```

### Task 4: Load a brain repo without a workspace

**Files:**
- Modify: `src/workspace/load.ts`
- Test: `test/unit/workspace/load.test.ts`

**Interfaces:**
- Produces: `BrainModel.workflowText: string | null`, the raw `.github/workflows/brain-mesh.yml`, read like `codeownersText`. An unreadable file gives `W_FILE_UNREADABLE`.
- Produces: `loadBrainRepo(dir: string, overrides?: Partial<LoadDeps>): Promise<WorkspaceModel>`. It returns a model with:
  - `root: dir`, `mesh: null`, `meshError: null`, `missing: []`, `unlisted: []`, `obsidianApp: null`.
  - One brain: `id = basename(dir)`, `dir: 'brains/<id>'`, `mount: { id, mode: 'contribute' }` (no `url`, so host checks and `planGenerated` treat it as a contributable, unpublished brain).
  - `paths`: every file and folder of `dir` (no `.git`), prefixed `brains/<id>/`, plus `brains/<id>`.
- Internal: the per-brain body of `loadWorkspace` moves into `loadBrain(fsDir: string, id: string, mount: Mount | null, deps: LoadDeps, warnings: Warning[]): Promise<BrainModel>`, so both loaders share it. `loadWorkspace`'s output must not change.

- [ ] **Step 1: Write the failing tests**

```ts
it('loadBrainRepo places the repo at brains/<folder name>', async () => {
  const dir = join(await tempDir(), 'brain-team-x');
  await writeTree(dir, Object.fromEntries(brainFiles(sharedManifest({ id: 'brain-team-x', name: 'X', description: 'X brain.', owner: '@org/x' }))));
  const ws = await loadBrainRepo(dir);
  expect(ws.brains.map((b) => [b.id, b.dir, b.mount])).toEqual([['brain-team-x', 'brains/brain-team-x', { id: 'brain-team-x', mode: 'contribute' }]]);
  expect(ws.paths.has('brains/brain-team-x/brain.yaml')).toBe(true);
  expect(ws.brains[0]!.workflowText).toContain('brain-mesh doctor --ci'); // after Task 5; until then assert null
});
it('loadWorkspace reads workflowText', async () => { /* fullWorkspace + a workflow file in the contribute brain */ });
```

The first test's `workflowText` line asserts `null` in this task. Task 5 flips it to the template once `brainFiles` writes the workflow.

- [ ] **Step 2: Run `npx vitest run test/unit/workspace/load.test.ts` and watch it fail**
- [ ] **Step 3: Implement**

Add `workflowText: null` to the literal `BrainModel` in `src/render/brain.ts` (`brainFiles`) and to the test helpers that build models; `npm run typecheck` lists them.

- [ ] **Step 4: Run `npm run typecheck && npx vitest run test/unit`**

Expected: PASS; the schema-1 baseline is unchanged.

- [ ] **Step 5: Commit**

```bash
git commit -am "feat: load a brain repo on its own, at a virtual brains/<id>"
```

### Task 5: The workflow file is generated content

**Files:**
- Create: `templates/brain/ci-workflow.yml`
- Create: `src/generate/ci-workflow.ts`
- Modify: `src/generate/plan.ts` (`GENERATORS`, `GENERATED_CODES`), `src/doctor/codes.ts`, `src/render/brain.ts` (`brainFiles` runs the new generator too), `docs/doctor-checks.md` (regenerated)
- Test: `test/unit/generate/ci-workflow.test.ts` (new), `test/unit/render/brain.test.ts`, `test/unit/doctor/codes.test.ts`

**Interfaces:**
- Produces: `ciWorkflowText(templatesDir?: string): string` (the template, read once) and `ciWorkflowGenerator: Generator`. The generator plans `planned('ci-workflow-outdated', b, '.github/workflows/brain-mesh.yml', b.workflowText, withEol(next, b.workflowText))` when `manifest.type === 'shared' && manifest.schema >= 2`. Otherwise it plans nothing.
- Produces: `CHECKS['ci-workflow-outdated'] = { severity: 'error', fixable: true, description: "A shared brain on schema 2 or later has no \`.github/workflows/brain-mesh.yml\`, or it differs from the one brain-mesh generates." }`

- [ ] **Step 1: Write the template, exactly:**

```yaml
# generated by brain-mesh for shared brains; run brain-mesh doctor --fix, do not edit.
# Put other checks in a workflow file of their own. Make the "brain-mesh / doctor" check required in the branch protection of main.
name: brain-mesh

on:
  pull_request:

permissions:
  contents: read

jobs:
  doctor:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      # Installed outside the checkout with an empty user config, so nothing the pull request
      # commits (an .npmrc, node_modules) can replace the checker.
      - name: Install brain-mesh outside the checkout
        working-directory: ${{ runner.temp }}
        env:
          NPM_CONFIG_USERCONFIG: ${{ runner.temp }}/empty-npmrc
        run: |
          touch "$NPM_CONFIG_USERCONFIG"
          npm install --prefix "$RUNNER_TEMP/bm" brain-mesh-ai-workspace@latest
      - name: brain-mesh doctor --ci
        run: '"$RUNNER_TEMP/bm/node_modules/.bin/brain-mesh" doctor --ci'
```

- [ ] **Step 2: Write the failing tests**

```ts
it('plans the workflow for a shared schema-2 brain', () => /* next === ciWorkflowText(), code ci-workflow-outdated, current null */);
it('plans nothing for a schema-1 or a personal brain', () => /* files: [] */);
it('a CRLF workflow is up to date', () => /* workflowText = template with \r\n; planned next === current */);
it('a hand-edited workflow is out of date', () => /* extra step → next !== current */);
it('the template runs doctor --ci and names no version but latest', () => {
  expect(ciWorkflowText()).toContain('doctor --ci');
  expect(ciWorkflowText()).toMatch(/brain-mesh-ai-workspace@latest\n/);
  expect(ciWorkflowText()).not.toMatch(/\{\{/);
});
// render/brain.test.ts
it('a new shared brain has the workflow, a new personal brain has none', () => /* brainFiles keys */);
```

Flip Task 4's `workflowText` assertion to `ciWorkflowText()`.

- [ ] **Step 3: Run `npx vitest run test/unit/generate test/unit/render` and watch them fail**
- [ ] **Step 4: Implement, then regenerate the checks page**

Run the generator that writes `docs/doctor-checks.md`; `test/unit/doctor/codes.test.ts` names it.

- [ ] **Step 5: Run `npx vitest run`**

Expected: PASS. Checked-in schema-2 fixtures now get `ci-workflow-outdated`: add the template to each with `doctor --fix` and commit the fixture files; the schema-1 baseline stays unchanged. Check that the `brain upgrade` 1 → 2 tests now list `.github/workflows/brain-mesh.yml` among the changed files, and extend the expected list in `test/unit/commands/upgrade.test.ts`.

- [ ] **Step 6: Commit**

```bash
git add templates/brain/ci-workflow.yml src/generate src/doctor/codes.ts src/render/brain.ts docs/doctor-checks.md test
git commit -m "feat: shared brains on schema 2 carry a generated brain-mesh CI workflow"
```

### Task 6: `doctor --ci`

**Files:**
- Modify: `src/commands/doctor.ts`
- Test: `test/unit/commands/doctor.test.ts` (new `describe('doctor --ci')`)

**Interfaces:**
- Consumes: `loadBrainRepo` (Task 4), `runChecks`.
- Produces: option `--ci` ("check the brain repo in this folder, without a workspace; for CI"). With `--ci`:
  - `[brain]` or `--fix` → `CliError(ErrorCode.Usage, '--ci checks the brain in this folder; it takes no brain and no --fix', ExitCode.Usage)`.
  - No `brain.yaml` in `cwd` → `CliError(ErrorCode.NotABrain, 'no brain.yaml in <cwd>; run doctor --ci at the root of a brain repo', ExitCode.Failure)`.
  - Host checks are not run; warnings gain `{ code: 'W_NETWORK_SKIPPED', message: 'owner and push-rights checks skipped: --ci' }`.
  - Finding paths are repo-relative: `brains/<id>/x` becomes `x`, and `brains/<id>` becomes `.`. `data.root` is `cwd`, `data.brains` is `[<id>]`. Exit code as without `--ci`.

- [ ] **Step 1: Write the failing tests**

Each test builds a repo with `brainFiles(sharedManifest(…))` in `join(tempDir(), 'brain-team-x')` and runs `run(['doctor', '--ci', '--json'], dir)`.

```ts
it('a new brain passes', …)                          // exitCode 0, no error or warning findings
it('a disallowed person key fails', …)               // notes/jane.md with `salary:` → exit 1, finding { code: 'person-key-not-allowed', path: 'notes/jane.md' }
it('a broken link fails with a repo-relative path', …) // path 'notes/a.md', line set
it('a link into another brain is only a warning', …)   // ../../brain-other/notes/x.md → link-unmounted, exit 0
it('other files under .github pass', …)                // .github/workflows/other.yml and .github/dependabot.yml → no findings
it('a hand-edited workflow fails', …)                  // ci-workflow-outdated at .github/workflows/brain-mesh.yml
it('an id that differs from the folder name fails', …) // folder brain-team-y → brain-id-mismatch
it('no brain.yaml is E_NOT_A_BRAIN', …)
it('rejects a brain argument and --fix', …)            // E_USAGE for each
it('never calls the host', …)                          // a fakeHost whose calls throw; still exit 0
```

- [ ] **Step 2: Run `npx vitest run test/unit/commands/doctor.test.ts -t "\-\-ci"` and watch them fail**
- [ ] **Step 3: Implement**

A `ciRun(ctx)` branch at the top of `run`. Keep `render` as it is: it prints `f.path`, which is already rewritten.

- [ ] **Step 4: Run `npm run typecheck && npx vitest run test/unit`**

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git commit -am "feat: doctor --ci checks a brain repo without a workspace"
```

### Task 7: The packed CLI runs the workflow's command

This proves the done-when as far as it can be proved offline: the exact `run:` line of the template, against the packed tarball, fails a brain with an error and passes a clean one.

**Files:**
- Modify: `test/e2e/doctor.test.ts`

- [ ] **Step 1: Write the test**

```ts
it('the workflow command fails a brain with a doctor error and passes a clean one', async () => {
  // dir = join(tempDir(), 'brain-team-x') written from brainFiles(sharedManifest(…)); git init + commit, as a checkout has
  // run `npx -y --package <tarball> brain-mesh doctor --ci --json` with npxEnv: exit 0
  // add notes/jane.md with a disallowed person key: exit 1, the finding at notes/jane.md
});
it('the template still runs doctor --ci', () => expect(ciWorkflowText()).toMatch(/\.bin\/brain-mesh" doctor --ci'\n/));
```

- [ ] **Step 2: Run `npx vitest run --project e2e test/e2e/doctor.test.ts`**

Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git commit -am "test: the packed CLI fails a brain PR with a doctor error the way the workflow runs it"
```

### Task 8: Docs, breakdown and the live check

**Files:**
- Modify: `README.md`, `docs/getting-started.md`, `docs/scenarios.md`, `docs/plan/v1-breakdown.md`, `docs/plan/v0-breakdown.md`, `GLOSSARY.md` (only if it lists `doctor` modes)

- [ ] **Step 1: README**

- `doctor` row: add `--ci`, using the wording of Task 6's interface.
- The `--fix` list gains "the CI workflow".
- *Why brain-mesh*, health checks paragraph: "and a shared brain's pull requests run the same checks in GitHub Actions".

- [ ] **Step 2: getting-started**

Add a short section for brain owners: the workflow arrives with `brain new`, `brain upgrade`, or the next `doctor --fix`. Make **brain-mesh / doctor** a required status check on `main` (Settings → Branches). Owner checks run on contributors' machines, not in CI.

- [ ] **Step 3: Scenario**

Add to `docs/scenarios.md`, under *By hand*, a check **CI1** for the next release's full run. On a scratch shared brain on GitHub with the workflow, open a PR with a disallowed person key: the check fails. Fix it: the check passes. Add CI1 to the *By hand* list.

- [ ] **Step 4: Breakdown**

- Chunk 18 status line: "Code done: … CI1 runs on the next alpha."
- Tick the folded minors in both breakdowns with "(Fixed in chunk 18.)", and the partial BOM line in v1.

- [ ] **Step 5: Run `npx vitest run test/unit/docs.test.ts`** (the link test)

Expected: PASS.

- [ ] **Step 6: Commit, then the full check**

```bash
git commit -am "docs: doctor --ci, the brain CI workflow and scenario CI1; tick the chunk 18 minors"
npm run typecheck && npx vitest run
```

Expected: both green. Then push and open the PR per AGENTS.md. The PR lists CI1 as the open manual check, for the next alpha's batched run.
