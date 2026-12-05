# Chunk 16: Registry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A company can set up a registry of shared brains, register a brain by PR that the registry's CI merges, mount a brain by id, and have the ask skill offer a registered brain when nothing mounted answers. Release 0.3.0.

**Architecture:** A new `src/registry/` module owns the registry format (entry schema, validation, change classification) and the cached clone in `.mesh/registry/`. New commands: `registry new`, `registry use`, `registry list`, `registry check` and `register`. `mount` resolves an id through the registry, and `init` gains `--registry`. GitHub-only steps (repo settings, ruleset, finding a PR) are new `Host` methods, faked in unit tests. The registry repo's files are templates under `templates/registry/`.

**Tech Stack:** TypeScript ESM, Node ≥ 22.12, commander, execa 10, `yaml`, zod, Vitest.

**Spec:** [design](../specs/2026-12-05-chunk-16-registry-design.md), which amends [docs/spec.md](../../spec.md) section 8, "Registry (v1)". The breakdown row is chunk 16 in [v1-breakdown.md](../../plan/v1-breakdown.md).

## Global Constraints

- Node 22.12 or newer, git, and a logged-in `gh` with the default scopes (spec 3).
- The package is `brain-mesh-ai-workspace`, and the command is `brain-mesh`. Subcommands are named with a space (`'registry new'`), like `'brain new'`.
- Every command keeps its `--json` envelope. Error codes start with `E_` and warning codes with `W_`; no existing code changes meaning.
- New error codes: `E_NO_REGISTRY`, `E_NOT_A_REGISTRY`, `E_REGISTRY_INVALID`, `E_NOT_REGISTERED`, `E_NOT_MAINTAINER`, `E_ID_TAKEN`. New warnings: `W_REGISTRY_STALE`, `W_REGISTRY_ENTRY_INVALID`, `W_REGISTRY_SETTINGS_SKIPPED`, `W_MAINTAINER_UNCHECKED`.
- Commands that commit `mesh.yaml` call `renderingWorkspaceRoot`, `assertGitIdentity` and `assertConfigClean` first, like `mount`.
- Never `reset --hard` or `clean` a user's tree. `.mesh/registry/` is brain-mesh's own cache, and is the one exception.
- Files are written with LF endings. Don't run `npx prettier`.
- Tests reach "github.com" repos through the `githubAlias` helper (`test/helpers/remotes.ts`), which rewrites `https://github.com/<org>/…` to local bare repos.
- `npm run typecheck && npx vitest run` is green after every task.

## Review Focus

1. **Two registrations at once.** Two branches each add a different `brains/<id>.yaml` from the same base. Each must classify as an addition, and merging one must leave the other's diff a pure addition. (Task 3 test "two additions from one base are both additions".)
2. **An entry change disguised as an addition.** A PR that adds `brains/new.yaml` and also edits `brains/old.yaml`, or renames a file, must not auto-merge. (Task 3 tests "an addition plus an edit is not an addition", "a rename is not an addition".)
3. **The registry URL changes in `mesh.yaml`.** After `registry use <other>`, `registry list` must read the new registry, not the old cache. (Task 4 test "a changed registry url replaces the cache".)
4. **A relative local path that looks like an id.** `mount brain-x` with a folder `brain-x` in the current directory resolves through the registry. `mount ./brain-x` still mounts the folder. (Task 7 tests.)
5. **Registering a brain whose local `brain.yaml` has unpushed edits.** The entry must carry origin's values, not the local ones. (Task 9 test "unpushed manifest edits are not registered".)

---

### Task 1: Entry schema, `registry:` in `mesh.yaml`, stricter `Owner`

Minor folded in: chunk 2, the `Owner` pattern.

**Files:**
- Create: `src/schemas/registry.ts`
- Modify: `src/schemas/common.ts` (`Owner`, `UserOwner`), `src/schemas/mesh.ts`, `src/schemas/json-schema.ts`, `src/output.ts` (the new codes above), `src/workspace/mesh-edit.ts`
- Create (generated): `schemas/registry-entry.schema.json`. Regenerate: `schemas/mesh.schema.json`, `schemas/brain.schema.json`
- Test: `test/unit/schemas/registry.test.ts`, `test/unit/schemas/json-schema.test.ts`, `test/unit/workspace/mesh-edit.test.ts`, `test/unit/schemas/common.test.ts` (or wherever `Owner` is tested; check with `grep -rln "Owner" test/unit/schemas`)

**Interfaces:**
- Produces in `src/schemas/registry.ts`:
  - `RegistryEntrySchema`, a strict object with `id: BrainId`, `name: string min 1`, `url: string min 1`, `description: string min 1`, `topics?: BrainId[]`, `owner: Owner`, `out_of_scope?: string`. `type RegistryEntry`.
  - `RegistryFileSchema = z.strictObject({ version: z.literal(1) })`.
  - `REGISTRY_VERSION = 1`.
- Produces in `src/schemas/mesh.ts`: `MeshConfigSchema` gains `registry: z.string().min(1).optional()`, placed after `user`.
- Produces in `src/workspace/mesh-edit.ts`: `export async function setRegistry(root: string, url: string): Promise<MeshConfig>`. It keeps comments and line endings like `editMesh`, and inserts `registry:` after `user:` when it is missing.

- [ ] **Step 1: Write the failing tests:**
  - `registry.test.ts`: a full entry parses. An entry without `owner` fails, and so does one with an unknown key. `topics` with `CI` (not kebab-case) fails.
  - `common.test.ts`: `Owner` rejects `@a--b`, `@trailing-`, a 40-character login and `@org-/team`. It accepts `@octo-user`, `@acme/platform` and `@acme/team.name_1`.
  - `mesh-edit.test.ts` `"setRegistry adds the field after user and keeps comments"`: on a `mesh.yaml` with a comment line. Expected: the file has `registry: <url>` on the line after `user:`, and the comment is unchanged. A second call with another URL replaces the value in place.
  - `json-schema.test.ts`: `jsonSchemaFiles()` has `registry-entry.schema.json`, and every file equals its copy in `schemas/` (extend the existing equality test).
- [ ] **Step 2: Run** `npx vitest run test/unit/schemas test/unit/workspace/mesh-edit.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement:**
  - `Owner` becomes `@<login>` or `@<org>/<team>`, where login and org follow the `GitHubLogin` rule and the team slug keeps `[A-Za-z0-9][A-Za-z0-9._-]*`.
  - Add the schemas and the `registry` field.
  - Add `'registry-entry.schema.json'` to `jsonSchemaFiles()` and regenerate the files.
  - Add the error codes to `ErrorCode`.
  - Write `setRegistry`.
- [ ] **Step 4: Run** the same tests, then the full suite. Expected: PASS. A fixture that used a now-invalid owner gets fixed, not the pattern.
- [ ] **Step 5: Commit** with `feat: registry entry schema and the registry field in mesh.yaml; Owner follows GitHub login rules`.

### Task 2: More github.com URL forms, and the canonical clone URL

Minor folded in: chunk 8, `githubRepoOf`.

**Files:**
- Modify: `src/host/github.ts`, `src/host/host.ts`, `test/helpers/host.ts`
- Test: `test/unit/host/github.test.ts`

**Interfaces:**
- Produces: `Host.cloneUrl(repo: RepoRef): string`. In `githubHost` and the fake host it returns `https://github.com/${owner}/${name}.git`.

- [ ] **Step 1: Write the failing tests** (table-driven `githubRepoOf`). Each of these gives `{ owner: 'acme', name: 'brain-x' }`:
  - `https://user@github.com/acme/brain-x.git`
  - `ssh://git@github.com:22/acme/brain-x.git`
  - `github.com:acme/brain-x.git`
  - `git@github.com-work:acme/brain-x.git`
  - `ssh://git@github.com-work/acme/brain-x`

  `https://gitlab.com/acme/brain-x.git` and `git@example.com:acme/brain-x.git` stay null. `cloneUrl({owner:'acme',name:'brain-x'})` is `https://github.com/acme/brain-x.git`.
- [ ] **Step 2: Run** `npx vitest run test/unit/host`. Expected: FAIL.
- [ ] **Step 3: Implement:** extend `REPO_URL`. An optional `user@` is allowed in https, an optional `:<port>` in ssh, and the host is `github\.com(?:-[A-Za-z0-9_.-]+)?` in ssh and scp forms only. Add `cloneUrl` to the interface, `githubHost` and `fakeHost`.
- [ ] **Step 4: Run** the host tests and the full suite. Expected: PASS.
- [ ] **Step 5: Commit** with `fix: github URLs with a user, a port, no user, or an SSH host alias are recognised`.

### Task 3: Registry validation and `registry check`

**Files:**
- Create: `src/registry/validate.ts`, `src/commands/registry.ts`
- Modify: `src/commands/index.ts`
- Test: `test/unit/registry/validate.test.ts`, `test/unit/commands/registry-check.test.ts`
- Helper: add `registryRemote(base, name, entries?: RegistryEntry[]): Promise<string>` to `test/helpers/remotes.ts`. It is a bare repo whose `main` holds `registry.yaml` (`version: 1`) and one `brains/<id>.yaml` per entry.

**Interfaces:**
- Produces in `src/registry/validate.ts`:
  - `interface RegistryProblem { path: string; message: string }`;
  - `async function validateRegistry(dir: string): Promise<{ entries: RegistryEntry[]; problems: RegistryProblem[] }>`;
  - `type ChangeKind = { kind: 'addition'; id: string } | { kind: 'other' }`;
  - `async function classifyChange(dir: string, base: string): Promise<ChangeKind>`.
- Produces `registryCheckCommand: CommandDef`, named `'registry check'`, option `--base <ref>`. Data: `{ valid: boolean, problems: RegistryProblem[], change: ChangeKind | null, auto_merge: boolean }`.

- [ ] **Step 1: Write the failing tests** in `validate.test.ts`, on folders written with `writeFiles`:
  - a valid registry with two entries gives no problems;
  - a missing `registry.yaml` gives a problem on `registry.yaml`, and so does `version: 2`, whose message says a newer brain-mesh is needed;
  - `brains/brain-a.yaml` whose `id` is `brain-b` gives `file name must be the id`;
  - a `url` of `https://github.com/acme/other.git` for `id: brain-a` gives `url must name the repo brain-a`;
  - `brains/notes.txt` and `brains/sub/x.yaml` each give `only brains/<id>.yaml files belong here`;
  - an entry missing `owner` gives the schema message.

  For `classifyChange`, in a git repo with a base commit:
  - adding one valid entry gives `{kind:'addition', id}`;
  - `"two additions from one base are both additions"`: two branches, each adding a different file, classify as additions; after merging one into the base, the other's diff against the new base is still an addition;
  - `"an addition plus an edit is not an addition"`;
  - `"a rename is not an addition"`;
  - deleting an entry gives `other`;
  - adding a `README.md` change alongside an entry gives `other`.
- [ ] **Step 2: Write the failing tests** in `registry-check.test.ts`, through `run`:
  - a valid addition exits 0 with `auto_merge: true`;
  - an invalid entry exits 1 with `E_REGISTRY_INVALID`, and its message lists `path: message` lines;
  - an edit exits 0 with `auto_merge: false`;
  - with `GITHUB_OUTPUT` pointing at a temp file (set it through `process.env` and restore it after the test), the file ends with `auto_merge=true\n`;
  - with no `--base`, it only validates, and `change` is null.
- [ ] **Step 3: Run** `npx vitest run test/unit/registry test/unit/commands/registry-check.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement:**
  - `validateRegistry` parses with `yaml` and the Task 1 schemas, and checks the url's repo name with `repoNameFromUrl`.
  - `classifyChange` reads `git diff --name-status --no-renames <base>...HEAD`. With `--no-renames`, a rename shows as `D`+`A`, so it is `other`. Exactly one line `A\tbrains/<id>.yaml`, with nothing else, is an addition.
  - `registry check` runs in `ctx.cwd`. `auto_merge` is `valid && change?.kind === 'addition'`. It appends `auto_merge=<bool>\n` to `process.env.GITHUB_OUTPUT` when that is set. When invalid, it throws `E_REGISTRY_INVALID` (exit 1) after writing the output line.
  - Register it in `commandsFor`.
- [ ] **Step 5: Run** the same tests and the full suite. Expected: PASS.
- [ ] **Step 6: Commit** with `feat: registry check validates a registry and says when a PR is a plain addition`.

### Task 4: The registry cache

**Files:**
- Create: `src/registry/cache.ts`
- Test: `test/unit/registry/cache.test.ts`

**Interfaces:**
- Consumes: `validateRegistry` (Task 3), `readMesh` (`src/workspace/mesh-edit.ts`).
- Produces:
  - `export const REGISTRY_CACHE = '.mesh/registry'`;
  - `export async function registryUrl(root: string): Promise<string>`, which throws `E_NO_REGISTRY` with `no registry is set in mesh.yaml; run brain-mesh registry use <url>`;
  - `export async function loadRegistry(root: string, url?: string): Promise<{ url: string; entries: RegistryEntry[]; warnings: Warning[]; stale: boolean }>`. `url` defaults to `registryUrl(root)`.

- [ ] **Step 1: Write the failing tests** with `initWorkspace` and `registryRemote`:
  - the first load clones into `.mesh/registry/` and returns the entries;
  - after `pushToRemote` adds an entry, the next load sees it;
  - `"a changed registry url replaces the cache"`: two registries, load with one and then the other; the second's entries are returned, and `git remote get-url origin` in the cache is the second URL;
  - when the remote folder is renamed away after one load, the next load returns the cached entries, `stale: true` and `W_REGISTRY_STALE`;
  - with no cache and an unreachable URL, it throws `E_GIT`;
  - a remote without `registry.yaml` throws `E_NOT_A_REGISTRY`;
  - an invalid entry is left out, with `W_REGISTRY_ENTRY_INVALID` naming its file;
  - no `registry:` in `mesh.yaml` throws `E_NO_REGISTRY`.
- [ ] **Step 2: Run** `npx vitest run test/unit/registry/cache.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement:**
  - With no cache, or a cache whose origin differs: remove the folder, then `git clone --depth 1 -q <url> .mesh/registry`.
  - Otherwise: `git fetch --depth 1 -q origin`, then `git reset --hard -q origin/HEAD`, falling back to `FETCH_HEAD` when `origin/HEAD` is missing.
  - All git calls pass `{ network: true }`.
  - A fetch failure with a usable cache gives `W_REGISTRY_STALE`; problems at the root level (`registry.yaml`) throw `E_NOT_A_REGISTRY`.
- [ ] **Step 4: Run** the same file. Expected: PASS.
- [ ] **Step 5: Commit** with `feat: the registry is read from a cached clone in .mesh/registry`.

### Task 5: `registry use` and `init --registry`

**Files:**
- Modify: `src/commands/registry.ts`, `src/commands/init.ts`, `src/workspace/create.ts` (`meshYaml` takes an optional registry), `src/commands/index.ts`
- Test: `test/unit/commands/registry-use.test.ts`, `test/unit/commands/init.test.ts`

**Interfaces:**
- Consumes: `setRegistry` (Task 1), `loadRegistry` (Task 4), `record` and `renderingWorkspaceRoot` (`src/commands/mount.ts`).
- Produces:
  - `export async function useRegistry(root: string, url: string): Promise<{ commit: string | null; pushed: boolean; warnings: Warning[] }>`, which Task 8 reuses;
  - `registryUseCommand`, named `'registry use'`, argument `<url>`, data `{ registry, brains: number, commit, pushed }`.

- [ ] **Step 1: Write the failing tests:**
  - `registry use <url>` sets the field, makes one commit `Use registry <url>`, pushes, and reports `brains` as the entry count;
  - a URL with no `registry.yaml` refuses with `E_NOT_A_REGISTRY`, and `mesh.yaml` is unchanged;
  - an edited `mesh.yaml` refuses with `E_WORKSPACE_DIRTY`;
  - the same URL again makes no commit (`commit: null`);
  - a relative local path is made absolute (`absoluteUrl`);
  - in `init.test.ts`, `init --registry <url>` gives a first commit whose `mesh.yaml` has `registry: <url>`;
  - `init --registry` in a restore folder is `E_USAGE`, with a message containing `registry use`.
- [ ] **Step 2: Run** those files. Expected: FAIL.
- [ ] **Step 3: Implement.** `useRegistry` calls `loadRegistry(root, url)` before writing anything, then `setRegistry`, `renderWorkspace` and `record`. `init --registry` checks the registry before the first file is written, as it does for every other check.
- [ ] **Step 4: Run** those files and the full suite. Expected: PASS.
- [ ] **Step 5: Commit** with `feat: registry use and init --registry point a workspace at a registry`.

### Task 6: `registry list`

**Files:**
- Modify: `src/commands/registry.ts`, `src/commands/index.ts`
- Test: `test/unit/commands/registry-list.test.ts`

**Interfaces:**
- Produces `registryListCommand`, named `'registry list'`, argument `[words...]`. Data: `{ registry: string, stale: boolean, brains: (RegistryEntry & { mounted: 'read' | 'contribute' | null })[] }`, sorted by id.

- [ ] **Step 1: Write the failing tests** on a registry with `brain-sre` (topics `on-call`, `monitoring`) and `brain-platform`, one of them mounted `read`:
  - with no words it lists both, with `mounted` set on the mounted one;
  - `list on-call` gives only `brain-sre`;
  - `list ON-CALL monitoring` gives `brain-sre` (case-insensitive, every word must match);
  - `list sre platform` gives nothing;
  - a word found only in `out_of_scope` matches;
  - the text output has the line `brain-sre  SRE: <description>` and `(mounted: read)` on the mounted one;
  - with no registry set, it is `E_NO_REGISTRY`.
- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Implement**, using `loadRegistry` and `readMounts`.
- [ ] **Step 4: Run** the file. Expected: PASS.
- [ ] **Step 5: Commit** with `feat: registry list shows and filters registered brains`.

### Task 7: `mount <id>`

Minor folded in: chunk 9, "an unreachable URL through `mount`" is untested.

**Files:**
- Modify: `src/commands/mount.ts`
- Test: `test/unit/commands/mount.test.ts`

**Interfaces:**
- Consumes: `loadRegistry` (Task 4).
- Produces: `mount`'s argument becomes `<id-or-url>`. `MountData` gains `registered: boolean`.

- [ ] **Step 1: Write the failing tests** with `githubAlias` and a registry holding `brain-sre` at `https://github.com/acme/brain-sre.git`:
  - `mount brain-sre` clones it, and `mesh.yaml` records `url: https://github.com/acme/brain-sre.git` with `registered: true`;
  - `mount brain-sre --mode contribute` with fake-host permission `read` refuses with `E_NO_PUSH_RIGHTS`;
  - `mount brain-nope` is `E_NOT_REGISTERED`, with a message naming `registry list`;
  - `mount brain-sre` with no registry is `E_NO_REGISTRY`;
  - a folder `brain-x` in cwd: `mount brain-x` resolves through the registry (and gives `E_NOT_REGISTERED` there), while `mount ./brain-x` mounts the folder;
  - an unreachable URL (`<base>/missing.git`) is `E_GIT`, with no `brains/missing/` and `mesh.yaml` unchanged.
- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Implement.** When `BrainId.safeParse(arg).success`, look up the entry and use its `url`; otherwise use `absoluteUrl(arg, cwd)` as today.
- [ ] **Step 4: Run** the file and the full suite. Every existing test that mounts a bare relative path is changed to `./`. Expected: PASS.
- [ ] **Step 5: Commit** with `feat: mount <id> mounts a registered brain`.

### Task 8: Host settings and `registry new`

**Files:**
- Create: `templates/registry/registry.yaml`, `templates/registry/README.md`, `templates/registry/workflow.yml`, `src/registry/scaffold.ts`
- Modify: `src/host/host.ts`, `src/host/github.ts`, `test/helpers/host.ts`, `src/commands/registry.ts`, `src/commands/index.ts`, `package.json` `files` (if `templates/` is not already included as a whole)
- Test: `test/unit/host/github.test.ts`, `test/unit/registry/scaffold.test.ts`, `test/unit/commands/registry-new.test.ts`

**Interfaces:**
- Produces on `Host`:
  - `setRepoSettings(repo: RepoRef, s: { allowAutoMerge: boolean; deleteBranchOnMerge: boolean }): Promise<'applied' | 'forbidden'>`, which is `PATCH repos/{o}/{r}`;
  - `protectDefaultBranch(repo: RepoRef, requiredCheck: string): Promise<'applied' | 'forbidden'>`, which is `POST repos/{o}/{r}/rulesets` with target `branch`, include `~DEFAULT_BRANCH`, and the rules `pull_request` (0 approvals), `required_status_checks` (context `requiredCheck`), `non_fast_forward` and `deletion`;
  - `findPullRequest(repo: RepoRef, head: string): Promise<string | null>`, which is `GET repos/{o}/{r}/pulls?head={o}:{head}&state=open`.

  In each, 403 and 404 answers give `'forbidden'`, and other failures throw like `permission`. The fake host records `settings o/r`, `ruleset o/r check` and `findPr o/r head`, and takes `settingsResult` and `openPrs` options.
- Produces in `src/registry/scaffold.ts`: `export async function registryFiles(pin: string): Promise<Record<string, string>>`, keyed `registry.yaml`, `README.md`, `.github/workflows/registry.yml`.
- Produces `registryNewCommand({ host })`, named `'registry new'`, argument `<git-url>`. Data: `{ url, settings: 'applied' | 'skipped', used: boolean, commit, pushed }`.

- [ ] **Step 1: Write the failing tests:**
  - **`github.test.ts`:** with a stub `GhRunner`, check the method, path and JSON body for each new method, and that a 403 gives `'forbidden'`.
  - **`scaffold.test.ts`:** `registryFiles('0.3.0')`:
    - the workflow contains `brain-mesh-ai-workspace@0.3.0 registry check --base`;
    - the `merge` job has `if: needs.check.outputs.auto_merge == 'true'`, `contents: write` and `pull-requests: write`, and `gh pr merge` with `--auto --squash` and the plain `--squash` fallback;
    - the `check` job checks out with `fetch-depth: 0` and has `contents: read`;
    - `registry.yaml` is `version: 1\n`;
    - running `validateRegistry` on the written files gives no problems.
  - **`registry-new.test.ts`:**
    - **Empty remote, admin:** with `githubAlias` and an empty remote `https://github.com/acme/registry.git`, the fake host gives `admin`. Expected: one commit on `main` with the three files plus an empty `brains/.gitkeep`, then `settings acme/registry` and `ruleset acme/registry check` in `calls`, and `settings: 'applied'`.
    - **Not admin:** permission `write`. Expected: `W_REGISTRY_SETTINGS_SKIPPED`, whose message lists "allow auto-merge", "require a pull request" and the `check` status check.
    - **Settings refused:** `settingsResult: 'forbidden'` gives the same warning.
    - **Non-empty remote:** `E_REMOTE_NOT_EMPTY`.
    - **Inside a workspace:** `mesh.yaml` gets `registry:` and `used: true`.
    - **Outside a workspace:** `used: false`, with no error.
- [ ] **Step 2: Run** those files. Expected: FAIL.
- [ ] **Step 3: Write the templates.**
  - **Workflow:** `on: pull_request` to the default branch, Node 22, and `npx -y brain-mesh-ai-workspace@{{pin}} registry check --base ${{ github.event.pull_request.base.sha }}`. The `merge` job runs `gh pr merge "$PR" --auto --squash || gh pr merge "$PR" --squash`, with `GH_TOKEN: ${{ github.token }}`.
  - **README:** how to register (`brain-mesh register <id>`); that only additions merge on their own; how to tighten (required reviews in the ruleset, CODEOWNERS on `brains/`, deleting the `merge` job); how to bump `{{pin}}` by hand.
- [ ] **Step 4: Implement the command.**
  1. `assertEmptyRemote`.
  2. Build the files in `mkdtemp(join(tmpdir(), 'brain-mesh-registry-'))`, `git init -b main`, commit `Set up brain-mesh registry`, push. Remove the temp folder in `finally`.
  3. If `host.repoOf(url)` is null, skip the settings with the warning. Otherwise, when `permission` is `admin`, call both settings methods; any `'forbidden'` gives the warning.
  4. If `findWorkspaceRoot(cwd)` finds a workspace, call `useRegistry`.
- [ ] **Step 5: Run** those files and the full suite. Expected: PASS.
- [ ] **Step 6: Commit** with `feat: registry new sets up a registry repo with its auto-merge workflow`.

### Task 9: `register`

**Files:**
- Create: `src/registry/register.ts`
- Modify: `src/commands/registry.ts` (or a new `src/commands/register.ts`), `src/commands/index.ts`
- Test: `test/unit/commands/register.test.ts`

**Interfaces:**
- Consumes: `loadRegistry`, `RegistryEntrySchema`, `Host.cloneUrl`, `Host.findPullRequest`, `Host.createPullRequest`, `SharedBrainManifestSchema`.
- Produces `registerCommand({ host })`, named `'register'`, argument `<id>`, option `--update`. Data: `{ id, status: 'opened' | 'pending' | 'registered', pr: { number: number | null, url: string } | null, entry: RegistryEntry }`.

- [ ] **Step 1: Write the failing tests** with `githubAlias`, a registry `https://github.com/acme/registry.git`, and `brain-sre` mounted from `https://github.com/acme/brain-sre.git` with the fake host giving `maintain`:
  - it opens one PR on `acme/registry` from `mesh/octo-user/register-brain-sre`; the remote branch holds exactly one new file, `brains/brain-sre.yaml`, whose `url` is `https://github.com/acme/brain-sre.git` and whose fields equal origin's `brain.yaml`; `status: 'opened'`;
  - `registry check --base main`, run on that branch's clone, gives `auto_merge: true`;
  - `"unpushed manifest edits are not registered"`: edit `description` in the local clone and commit it without pushing; the entry has origin's description;
  - permission `write` gives `E_NOT_MAINTAINER` and no branch pushed;
  - an id already registered with the same URL and fields gives `status: 'registered'` and no PR;
  - the same id with a different URL gives `E_ID_TAKEN`;
  - the same id with a changed description and no `--update` gives `E_USAGE`, with a message containing `--update`;
  - `--update` opens a PR from `mesh/octo-user/update-brain-sre`, and `registry check` gives `auto_merge: false`;
  - `--update` on an unregistered id gives `E_NOT_REGISTERED`;
  - with the remote branch already there and `openPrs` holding its URL, it gives `status: 'pending'` with that URL, and no second push or PR;
  - an unpublished brain gives `E_UNKNOWN_BRAIN`, with a message containing `brain publish`;
  - an unknown id gives `E_UNKNOWN_BRAIN`;
  - a registry at a local path gives `E_NOT_SUPPORTED`, before any push;
  - no registry gives `E_NO_REGISTRY`.
- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Implement**, in this order, failing before any push:
  1. Resolve the mount.
  2. Run `git fetch -q origin` in `brains/<id>`, then `git show origin/HEAD:brain.yaml`, parse it with the shared schema, and check the ids.
  3. Check the permission; `W_MAINTAINER_UNCHECKED` when `repoOf` is null.
  4. `loadRegistry`, and decide `status`.
  5. Find the open PR.
  6. Clone the registry into a temp folder, branch, write the entry with `yaml` `stringify`, commit `Register <id>` or `Update <id>`, push, and create the PR. Base: the registry clone's default branch. Title: the commit message. Body: the entry's description and owner.
- [ ] **Step 4: Run** the file and the full suite. Expected: PASS.
- [ ] **Step 5: Commit** with `feat: register opens a registry PR for a brain you maintain`.

### Task 10: The ask skill offers registered brains

Minor folded in: chunk 14, `skills.test.ts` hardcodes the subcommand words.

**Files:**
- Modify: `skills/ask/SKILL.md`, `test/unit/skills/skills.test.ts` (the file with the `new|publish|upgrade` regex)
- Test: `test/unit/skills/skills.test.ts`

- [ ] **Step 1: Write the failing tests:**
  - the skill-call regex is built from `defaultCommands`: two-word names give the alternation of their second words;
  - a new test, `"ask offers registered brains when nothing answers"`: the ask skill's section `## 5. No answer` contains `{{cli}} registry list --json`, `E_NO_REGISTRY` and `mount`.
- [ ] **Step 2: Run** `npx vitest run test/unit/skills`. Expected: the new test FAILS.
- [ ] **Step 3: Write the step** in `## 5. No answer`, before the existing "name the owner" guidance:
  - run `{{cli}} registry list --json <two to four key words from the question>`;
  - for each brain that isn't mounted and whose description or topics fit, tell the user, for example "I don't have this, but `<id>` (<description>) might; mount it to read?";
  - run `{{cli}} mount <id> --json` only after a yes, then search it and answer;
  - when the result is `E_NO_REGISTRY`, or nothing fits, go on without mentioning the registry.
- [ ] **Step 4: Run** the skills tests and the full suite. Expected: PASS.
- [ ] **Step 5: Commit** with `feat: the ask skill offers registered brains that might answer`.

### Task 11: Docs

**Files:**
- Modify: `README.md`, `docs/getting-started.md`, `docs/spec.md`, `GLOSSARY.md`, `docs/scenarios.md`, `test/unit/scenarios.test.ts`, `docs/plan/v1-breakdown.md`, `docs/plan/v0-breakdown.md`

- [ ] **Step 1: README.**
  - Add a *What sets it apart* bullet, **"A registry that knows where the knowledge lives."** It covers:
    - teams register their brain once, and anyone finds and mounts it by id;
    - when nothing you have mounted answers, your agent says which registered brain might, and offers to add it to your workspace;
    - registration is a PR that merges on its own when the entry is well-formed, and companies can require reviews in GitHub's settings.
  - Remove "Brains are mounted by git URL for now; a registry to discover them is planned."
  - *Commands* table: rows for `registry new`, `registry use`, `registry list`, `registry check` and `register`. `mount` becomes `mount <id-or-url>`, and `init` gains `--registry`.
- [ ] **Step 2: getting-started.md.** Add a "Setting up a registry" section:
  - create an empty org repo;
  - `brain-mesh registry new <url>`;
  - give the people who register write access;
  - the manual settings when you aren't an admin;
  - how to tighten it (required reviews, CODEOWNERS, removing the `merge` job);
  - bumping the pin;
  - then `registry use` for each user, and `register` for each brain maintainer.
- [ ] **Step 3: spec.md.**
  - Section 8, "Registry (v1)": file per brain, the entry fields with `owner`, the canonical HTTPS URL, and auto-merge only for additions.
  - The section 4 `mesh.yaml` sketch gains `registry:`.
  - Section 5.2: "a registry entry is copied from these fields" stays.
  - The command table: `mount <id-or-url>`, the `registry` commands and `init --registry`.
  - Mark the 2026-12-05 decisions in "Decided".
- [ ] **Step 4: GLOSSARY.md.** Update *Registry* ("the repo listing the shared brains that can be discovered and mounted by id") and add *Registry entry* ("one brain's line in the registry, copied from its manifest").
- [ ] **Step 5: scenarios.md.** Add a `## Registry` section with R1–R4, each with **Setup**, **Prompt** and **Pass when**:
  - **R1:** `registry new` on an empty `wildfeuer-labs` repo.
  - **R2:** `register brain-sandbox` opens a PR that merges on its own.
  - **R3:** a second workspace runs `registry use`, then `mount brain-sandbox`.
  - **R4:** ask a question only `brain-sandbox` answers, from a workspace that hasn't mounted it; the agent names it and offers to mount it.

  Add `R1`–`R4` to the id list in `scenarios.test.ts`, and add `R` to its `/^[PSUC]\d/` filter.
- [ ] **Step 6: Breakdowns.**
  - Tick the folded-in minors, each with "(Fixed in chunk 16.)": chunk 2 `Owner`, chunk 8 `githubRepoOf`, chunk 9 the unreachable-URL item (the other two parts of that item stay open, so split it), and chunk 14 `skills.test.ts`.
  - Replace "Version 0.2.1 waits for publishing" with "0.2.1 is on `latest`".
  - Add the chunk 16 status line.
- [ ] **Step 7: Run** `npx vitest run test/unit/docs.test.ts test/unit/scenarios.test.ts`. Expected: PASS.
- [ ] **Step 8: Commit** with `docs: registry in the README, getting started, spec, glossary and scenarios`.

### Task 12: Release

- [ ] **Step 1:** Bump to `0.3.0-alpha.1`, commit `chore: 0.3.0-alpha.1`, open the PR. Ramon merges it and publishes it to `next` (docs/releasing.md).
- [ ] **Step 2:** Ramon runs R1–R4 on wildfeuer-labs with the alpha and records them in the run log. Check there whether `gh pr merge --auto` merges an already-mergeable PR at once or needed the fallback, and note it in the design doc's "Left to the builder".
- [ ] **Step 3:** Fix what the run finds, test-first. Then `chore: 0.3.0`, PR, and Ramon publishes it to `latest`.
