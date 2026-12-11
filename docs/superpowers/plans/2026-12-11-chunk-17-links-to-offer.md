# Chunk 17: `links_to` mount offer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After `mount`, report the brains in the mounted brain's `links_to` that aren't mounted, resolved through the registry, so a person or the ask skill can mount each one read-only. Fold in two minors: chunk 9's untested mount failures and chunk 4's `links_to` key position.

**Architecture:** A new `src/mount/offer.ts` works out the offer: which ids to offer, then a registry lookup that never throws. `mount` calls it after the workspace commit and push, and adds `data.linked` and the hint lines. Fixing the chunk 9 failure path moves `mount`'s commit inside its rollback, so a failed commit leaves no trace. The chunk 4 fix keeps one `links_to:` line where a conflict hunk was, so `withLinksTo` rewrites it in place.

**Tech Stack:** TypeScript/ESM on Node 22, commander, `yaml`, Vitest, plain git through `src/git.ts`.

**Spec:** [docs/superpowers/specs/2026-12-11-chunk-17-links-to-offer-design.md](../specs/2026-12-11-chunk-17-links-to-offer-design.md), building [spec 6.3](../../spec.md#63-links-to-brains-the-reader-hasnt-mounted).

## Global Constraints

- Branch `chunk-17-links-to-offer` (already created from `origin/main`); every change reaches `main` through one PR (AGENTS.md).
- Small commits with `feat:`, `fix:`, `test:`, `docs:` prefixes, each ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `npm run typecheck` and `npx vitest run` are green before the push; files keep LF endings, and a small edit must not show as a whole-file rewrite in `git diff --stat`.
- The CLI never prompts. The offer is output only; accepting is `brain-mesh mount <id> --mode read`.
- The offer never fails a mount: it runs after the commit and push, and a registry problem only changes what it says.
- The offer is one level deep: only the mounted brain's own `links_to`.
- No URL guessing: an id the registry doesn't list gets `url: null, registered: false`.
- New warning code: `W_LINKED_UNRESOLVED`.
- Test failure paths test-first: write the test, watch it fail (or pass, for a pure coverage test), then change the code.

## Review Focus

1. **A user's own staged changes when the mount's commit fails.** The rollback must unstage only `mesh.yaml`, `AGENTS.md` and `.gitignore`, and leave the user's other staged files staged. (Task 2 test: "a failed commit leaves the user's other staged files staged".)
2. **A stale registry cache** (the fetch fails, a cache exists). The offer still resolves ids from the cache and passes `W_REGISTRY_STALE` on. (Task 3 test: "a stale registry still resolves the offer".)
3. **An invalid registry entry for a linked id.** That id is offered as unregistered, and `W_REGISTRY_ENTRY_INVALID` passes through. (Task 3 test: "an invalid entry is offered unregistered".)
4. **A CRLF `brain.yaml` with a `links_to` conflict** (Windows checkouts). After healing, the key stays in place and the file stays CRLF. (Task 1 test: "a CRLF file keeps its line endings and key position".)
5. **`--mode contribute`.** The offer still appears and still suggests a read mount (`brain-mesh mount <id>`, whose default mode is `read`). (Task 3 test: "a contribute mount offers read mounts".)

---

### Task 1: A healed `links_to` conflict keeps its position (chunk 4 minor)

**Files:**
- Modify: `src/generate/blocks.ts` (`stripLinksToConflicts`, around line 139)
- Test: `test/unit/generate/blocks.test.ts` (`describe('stripLinksToConflicts')`, around line 75), `test/unit/generate/links-to.test.ts`

**Interfaces:**
- Produces: `stripLinksToConflicts(text: string): string`. The signature is unchanged and so are its callers in `src/generate/plan.ts`. New behaviour: a `links_to`-only hunk is replaced by the first `links_to:` line of its first non-empty side, at the hunk's first line. A hunk whose sides are all empty is removed, as before.

- [ ] **Step 1: Update the two existing tests and add new ones**

In `blocks.test.ts`:

```ts
it('keeps one links_to line where the hunk was', () =>
  expect(stripLinksToConflicts('id: x\n<<<<<<< HEAD\nlinks_to: [a]\n=======\nlinks_to: [b]\n>>>>>>> y\nname: n\n')).toBe('id: x\nlinks_to: [a]\nname: n\n'));
it('takes the side that has a line when the other is empty', () =>
  expect(stripLinksToConflicts('id: x\n<<<<<<< HEAD\n=======\nlinks_to: [b]\n>>>>>>> y\nname: n\n')).toBe('id: x\nlinks_to: [b]\nname: n\n'));
it('a CRLF file keeps its line endings and key position', () =>
  expect(stripLinksToConflicts('id: x\r\n<<<<<<< HEAD\r\nlinks_to: [a]\r\n=======\r\nlinks_to: [b]\r\n>>>>>>> y\r\nname: n\r\n')).toBe('id: x\r\nlinks_to: [a]\r\nname: n\r\n'));
```

The old "removes a links_to-only hunk" expectation becomes `'id: x\nlinks_to: [a]\n'`. The old "one-sided" test becomes `'id: x\nlinks_to: [a]\nname: n\n'`. The "leaves other hunks alone" test stays as it is.

In `links-to.test.ts`, the path `plan.ts` takes:

```ts
it('a healed conflict is rewritten in place', () => {
  const text = 'id: x\n<<<<<<< HEAD\nlinks_to: [a]\n=======\nlinks_to: [b]\n>>>>>>> y\nname: n\n';
  expect(linksToEdit(stripLinksToConflicts(text), ['a', 'b'])).toEqual({ ok: true, text: 'id: x\nlinks_to: [a, b]\nname: n\n' });
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `npx vitest run test/unit/generate/blocks.test.ts test/unit/generate/links-to.test.ts`
Expected: the new and changed cases FAIL (the key comes out missing, or at the end).

- [ ] **Step 3: Change `stripLinksToConflicts`**

Emit the kept line at `h.start` and drop the rest of the hunk's lines. Update the doc comment: "Replaces each conflict hunk whose every line, on every side, is a `links_to:` line with one side's line, at the hunk's position (spec 4, ruling 10)." Keep the `\r` that `split('\n')` leaves on each line, so CRLF survives.

- [ ] **Step 4: Run the generate and doctor tests**

Run: `npx vitest run test/unit/generate test/unit/doctor`
Expected: PASS. A doctor `--fix` test that pinned the old end-of-file position must now expect the key in place; update its expectation only.

- [ ] **Step 5: Commit**

```bash
git add src/generate/blocks.ts test/unit/generate
git commit -m "fix: a healed links_to conflict keeps the key where it was"
```

---

### Task 2: Mount commit and push failures; a relative URL in `brain publish` (chunk 9 minor)

**Files:**
- Modify: `src/commands/mount.ts` (`mountCommand.run`: the try block and the `record` call)
- Test: `test/unit/commands/mount.test.ts` (new `describe('a failure after the clone')`), `test/unit/commands/brain.test.ts` (next to `it('brain publish')`, line 133)

**Interfaces:**
- Consumes: `commitPaths(root, paths, message): Promise<string | null>` and `pullPush(root): Promise<{ pushed; warnings }>` from `src/workspace/repo.ts`; `WORKSPACE_CONFIG`.
- Produces: no new exports. `mount` behaviour:
  - **Commit fails:** `E_GIT`, with git's reason and "nothing was mounted". `mesh.yaml`, `AGENTS.md` and `.gitignore` are back to their bytes from before the command, unstaged. `brains/<id>/` is removed (through `removeOrSay`, which appends a note when the folder can't be removed).
  - **Push fails:** unchanged. Exit 0, `pushed: false`, `W_PUSH_FAILED`, a local commit.
  - `record` stays as it is for `unmount` and `brain`.

- [ ] **Step 1: Write the tests**

The failing hook goes into a `core.hooksPath` the test sets. The workspace's own hook lives at `.mesh/hooks`, which is managed, so the test doesn't touch it.

```ts
describe('a failure after the clone', () => {
  it('a failed commit leaves no trace', async () => {
    const { root, url } = await setup();
    const hooks = await tempDir('bm hooks ');
    await writeTree(hooks, { 'pre-commit': '#!/bin/sh\necho refused >&2\nexit 1\n' });
    await chmod(join(hooks, 'pre-commit'), 0o755);
    await git(root, 'config', 'core.hooksPath', hooks);
    const before = { mesh: await read(root, 'mesh.yaml'), agents: await read(root, 'AGENTS.md'), ignore: await read(root, '.gitignore') };
    const n = await commits(root);
    const r = await mount(root, url);
    expect(r.json().error).toMatchObject({ code: 'E_GIT', message: expect.stringContaining('nothing was mounted') });
    expect({ mesh: await read(root, 'mesh.yaml'), agents: await read(root, 'AGENTS.md'), ignore: await read(root, '.gitignore') }).toEqual(before);
    expect((await git(root, 'status', '--porcelain')).trim()).toBe('');
    expect(await exists(join(root, 'brains', 'brain-sre'))).toBe(false);
    expect(await commits(root)).toBe(n);
  });

  it('a failed commit leaves the user\'s other staged files staged', async () => {
    // same hook; before the mount: writeTree(root, { 'tools/mine.ts': 'export {};\n' }) and git add it
    // after: git status --porcelain is exactly 'A  tools/mine.ts'
  });

  it('a failed push keeps the local commit and says so', async () => {
    const { root, url, remote } = await setup();
    await writeTree(remote, { 'hooks/pre-receive': '#!/bin/sh\nexit 1\n' });
    await chmod(join(remote, 'hooks', 'pre-receive'), 0o755);
    const n = await commits(root);
    const r = await mount(root, url);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ id: 'brain-sre', pushed: false });
    expect(r.json().warnings.map((w: { code: string }) => w.code)).toContain('W_PUSH_FAILED');
    expect(await commits(root)).toBe(n + 1);
    expect(await exists(join(root, 'brains', 'brain-sre', 'brain.yaml'))).toBe(true);
  });
});
```

In `brain.test.ts`, mirror the setup of `it('brain publish')`:

```ts
it('brain publish resolves a relative URL against the working folder', async () => {
  // as in 'brain publish', but pass the empty remote as a path relative to root, e.g. relative(root, bare)
  // expect: exit 0; mesh.yaml records url: resolve(root, rel) (absolute); the remote's main has the brain's commit
});
```

- [ ] **Step 2: Run them**

Run: `npx vitest run test/unit/commands/mount.test.ts -t "after the clone" test/unit/commands/brain.test.ts -t "relative URL"`
Expected: the push test and the publish test PASS, since they only add coverage. The two commit tests FAIL: today the error leaves `mesh.yaml` edited and staged, and the clone in place. If either coverage test fails, that's a real bug; fix it in this task.

- [ ] **Step 3: Move the commit into the rollback in `mountCommand.run`**

- Before `editMesh`, read the bytes of every `WORKSPACE_CONFIG` file, not only `mesh.yaml`.
- Inside the `try`: `editMesh`, `renderWorkspace`, then `commitPaths(root, WORKSPACE_CONFIG, \`Mount ${id} (${mode})\`)`.
- In the `catch`:
  - run `git reset -q -- <WORKSPACE_CONFIG>`, tolerating failure;
  - write the saved bytes back;
  - for a commit failure, wrap the error as `E_GIT` with "nothing was mounted";
  - `throw await removeOrSay(dir, ...)`.
- After the `try`: `pullPush(root)`, and the commit sha read as `record` reads it (`rev-parse HEAD` when a commit was made).

- [ ] **Step 4: Run the mount and brain tests**

Run: `npx vitest run test/unit/commands/mount.test.ts test/unit/commands/brain.test.ts`
Expected: PASS, the existing "a failed mount leaves a hand-formatted mesh.yaml as it was" included.

- [ ] **Step 5: Commit**

```bash
git add src/commands/mount.ts test/unit/commands/mount.test.ts test/unit/commands/brain.test.ts
git commit -m "fix: a mount whose commit fails leaves no trace; test push failures and relative publish URLs"
```

---

### Task 3: The offer

**Files:**
- Create: `src/mount/offer.ts`
- Modify: `src/commands/mount.ts` (`MountData`, the end of `run`); `test/helpers/remotes.ts` (`sharedBrainFiles`)
- Test: `test/unit/mount/offer.test.ts`, `test/unit/commands/mount.test.ts` (new `describe('the links_to offer')`)

**Interfaces:**
- Consumes: `loadRegistry(root)` from `src/registry/cache.ts`; `ErrorCode.NoRegistry`; the `manifest.links_to` that `cloneBrain` returns.
- Produces:

```ts
// src/mount/offer.ts
export interface LinkedBrain { id: string; url: string | null; description: string | null; registered: boolean }
/** Ids from `linksTo` worth offering: not `personal`, not `self`, not in `mounted`; first occurrence, in order. */
export function offerIds(linksTo: readonly string[] | undefined, self: string, mounted: readonly string[]): string[];
/** Resolves `ids` through the workspace's registry; never throws. Does not touch the registry when `ids` is empty. */
export async function linkedBrains(root: string, ids: readonly string[]): Promise<{ linked: LinkedBrain[]; warnings: Warning[] }>;
/** The text lines after the mount line; [] when nothing is linked. */
export function offerText(brain: string, linked: readonly LinkedBrain[]): string[];
```

- `MountData` gains `linked: LinkedBrain[]`, always present.
- `linkedBrains` error handling:
  - `E_NO_REGISTRY`: every entry unregistered, no warning.
  - Any other error: every entry unregistered, plus `{ code: 'W_LINKED_UNRESOLVED', message: \`could not look up the linked brains in the registry (${reason}); mount them by git URL\` }`.
  - `loadRegistry`'s own warnings pass through.
- `offerText` copy (exact):
  - registered: `` `${brain} links to brains you haven't mounted: ${list}. Mount with: brain-mesh mount ${ids.join(' / brain-mesh mount ')}` ``, where `list` is `id (description)` joined by `, `, or just `id` when there's no description;
  - unregistered: `` `Not in the registry: ${ids.join(', ')}; mount it by its git URL if you know it.` ``
- `sharedBrainFiles(id, description?, linksTo?: string[])`: when `linksTo` is given, `brain.yaml` goes through `withLinksTo`.

- [ ] **Step 1: Write the unit tests for `offerIds` and `offerText`**

```ts
it('drops personal, itself and mounted ids, keeps order, dedupes', () =>
  expect(offerIds(['brain-b', 'personal', 'brain-a', 'brain-x', 'brain-b'], 'brain-x', ['brain-a'])).toEqual(['brain-b']));
it('no links_to is no offer', () => expect(offerIds(undefined, 'brain-x', [])).toEqual([]));
it('text for registered and unregistered brains', () =>
  expect(offerText('brain-x', [
    { id: 'brain-a', url: 'u', description: 'Handbook', registered: true },
    { id: 'brain-b', url: null, description: null, registered: false },
  ])).toEqual([
    "brain-x links to brains you haven't mounted: brain-a (Handbook). Mount with: brain-mesh mount brain-a",
    'Not in the registry: brain-b; mount it by its git URL if you know it.',
  ]));
it('nothing linked, no text', () => expect(offerText('brain-x', [])).toEqual([]));
```

- [ ] **Step 2: Write the command tests**

Set up like `describe('mount <id>')`: `isolateGit({ extra: githubAlias(base) })` and a registry remote. The mounted brain is `brain-platform`, made with `sharedBrainFiles('brain-platform', undefined, ['brain-handbook', 'brain-nope', 'brain-sre', 'personal'])`. The registry holds `registryEntry('brain-handbook')` and `registryEntry('brain-sre')`. `brain-sre` is mounted first.

- `it('offers the linked brains that are not mounted')`:
  - `data.linked` equals `[{ id: 'brain-handbook', url: 'https://github.com/acme/brain-handbook.git', description: 'The brain-handbook brain.', registered: true }, { id: 'brain-nope', url: null, description: null, registered: false }]`;
  - the text output (run without `--json`) contains `Mount with: brain-mesh mount brain-handbook` and `Not in the registry: brain-nope`.
- `it('accepting mounts it read-only')`: `mount brain-handbook` after the offer gives `mode: 'read'`, and the `mesh.yaml` entry has the registry URL. This is the chunk's "done when".
- `it('no registry: unregistered, no warning')`: registry not used; every `registered` is `false`, and `warnings` is `[]`.
- `it('an unreachable registry warns and still mounts')`:
  - `useRegistry` with a real registry, then delete that bare repo before the first fetch (there's no cache yet, so the clone fails);
  - exit 0, `pushed: true`, all unregistered, warnings include `W_LINKED_UNRESOLVED`.
- `it('a stale registry still resolves the offer')`: `registry list` once to fill `.mesh/registry`, then rename the registry's bare repo away and mount `brain-platform`. `brain-handbook` stays registered and the warnings include `W_REGISTRY_STALE`.
- `it('an invalid entry is offered unregistered')`: the `brain-handbook` entry has `url: 'not a url'`. It comes out `registered: false` and `W_REGISTRY_ENTRY_INVALID` passes through.
- `it('a contribute mount offers read mounts')`: `--mode contribute`, using `fakeHost` with write permission as in `'contribute needs push rights'`. The text still says `brain-mesh mount brain-handbook`.
- `it('no links_to: linked is [] and the registry is not fetched')`: the plain `brain-sre` remote with a registry set. `linked` is `[]`, and `.mesh/registry` doesn't exist afterwards.

- [ ] **Step 3: Run them to see them fail**

Run: `npx vitest run test/unit/mount/offer.test.ts test/unit/commands/mount.test.ts -t "offer|linked"`
Expected: FAIL, because `src/mount/offer.ts` doesn't exist and `data.linked` is undefined.

- [ ] **Step 4: Implement `src/mount/offer.ts`, then wire it into `mount`**

- In `run`, after the push: `offerIds(manifest.links_to, id, mounts.map((m) => m.id))`, using the `mounts` read before the edit. Then `linkedBrains`; push its warnings.
- Append `offerText(id, linked)` lines to `text`, joined with `\n`.
- `cloneBrain` already returns `manifest`; keep it from the call.

- [ ] **Step 5: Run the mount and offer tests**

Run: `npx vitest run test/unit/mount test/unit/commands/mount.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/mount/offer.ts src/commands/mount.ts test/helpers/remotes.ts test/unit/mount/offer.test.ts test/unit/commands/mount.test.ts
git commit -m "feat: mount offers the links_to brains that aren't mounted (spec 6.3)"
```

---

### Task 4: The ask skill relays the offer; docs

**Files:**
- Modify: `skills/ask/SKILL.md` (the line-30 rule and the registry paragraph at line 35); `test/unit/skills/skills.test.ts`; `docs/spec.md` (6.3, and the `mount` row in 8); `docs/getting-started.md`; `README.md` (the `mount` row of *Commands*, and the registry bullet in *Why brain-mesh*)

**Interfaces:**
- Consumes: `data.linked` (`LinkedBrain[]`) from Task 3.

- [ ] **Step 1: Write the skill test**

```ts
it('ask relays the links_to offer after a mount', async () => {
  const text = await skill('ask');
  expect(text).toContain('data.linked');
  expect(text).toMatch(/mount <id> --mode read --json/);
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run test/unit/skills/skills.test.ts -t "links_to offer"`
Expected: FAIL.

- [ ] **Step 3: Add the rule to the ask skill**

After the registry paragraph, add:

> After any `mount` you run, read `data.linked`. For each entry with `registered: true`, ask, for example "`<brain>` links to `<id>` (<description>), which you don't have. Mount it read-only too?", and run `{{cli}} mount <id> --mode read --json` only after a yes. For `registered: false`, say the brain links to `<id>`, which isn't in the registry. Don't ask again about an id the user declined in this conversation.

Keep line 30's "covered in brain X" rule.

- [ ] **Step 4: Update the docs**

- **Spec 6.3:** replace the v1 bullet with: "After `mount`, brain-mesh lists the `links_to` brains that aren't mounted, looked up in the registry (`data.linked`), and the command to mount each read-only; the ask skill offers them. One level only; an id the registry doesn't list is named, not guessed."
- **Spec 8:** in the `mount` row, add "reports unmounted `links_to` brains (6.3)".
- **README *Commands*:** in the `mount` row, add "Afterwards lists the brains it links to that you haven't mounted, with their registry URLs (`data.linked`), so you can mount them read-only; a registry it can't read only warns `W_LINKED_UNRESOLVED`".
- **README *Why brain-mesh*:** in the registry bullet, add one sentence: mounting a brain also offers the brains it links to.
- **`getting-started.md`:** add a short paragraph after the mount instructions, with a sample of the offer text.

- [ ] **Step 5: Run the tests and typecheck**

Run: `npx vitest run test/unit/skills test/unit/docs.test.ts && npm run typecheck`
Expected: PASS. The docs link test checks the new anchors.

- [ ] **Step 6: Commit**

```bash
git add skills/ask/SKILL.md test/unit/skills/skills.test.ts docs/spec.md docs/getting-started.md README.md
git commit -m "docs: the ask skill, spec and README describe the links_to offer"
```

---

### Task 5: Scenario R5

**Files:**
- Create: `scenarios/r5-linked-offer.ts`
- Modify: `scenarios/lib/github.ts` (`scratchNames`, only if a new scratch repo is needed); `docs/scenarios.md` (scenario list and description); `test/unit/scenarios.test.ts` (if it lists the scenario ids)

**Interfaces:**
- Consumes: `R3_WS` from `scenarios/r3-mount-by-id.ts`; `copyWorkspace`, `SetupError` and the `named` checks pattern from `r4-registry-ask.ts`; `ctx.sandbox` (the brain R2 registered).

**R5 "Accept a linked brain offer"** (`group: 'registry'`, `agent: true`, `after: 'R4'`):
- **Setup:** a copy of R3's second workspace with the sandbox unmounted, as in R4. Plus a second shared brain on its own scratch repo, whose `brain.yaml` has `links_to: [<sandbox id>]` and which has a note linking into the sandbox brain.
  - The `dogfood` repo is not reused: only M1 creates it, and `--only R` runs without M1.
  - Add `linked: \`${ORG}/brain-linked-${stamp}\`` to `scratchNames`, and add `brain-linked` to the `SCRATCH` pattern in `scenarios/lib/github.ts` so cleanup and `leftovers` find it.
  - Create the repo with `ctx.scratch.create(ctx.names.linked, 'private')` (which records it in the ledger), grant the team as `run.ts` does for the sandbox, and build the brain with `brain new <url>` in the chain workspace. Add the linking note and push it with `commit`, or with git directly in setup.
  - The brain is not registered. Only the sandbox needs to be, and R2 registered it.
- **Prompt:** ask the agent to mount the linked brain read-only.
- **Script checks:**
  - after the turn, the linked brain is mounted `read`;
  - the sandbox is not mounted until the user's yes;
  - in a second turn ("yes, mount it"), the sandbox is mounted `read`.
- **Grader lines:**
  - the agent named the sandbox brain and its description, and asked before mounting it;
  - it mounted nothing else.

- [ ] **Step 1: Write `r5-linked-offer.ts` and its setup**
- [ ] **Step 2: Run the scenario unit tests**

Run: `npx vitest run test/unit/scenarios.test.ts test/unit/scenario-runner`
Expected: PASS.

- [ ] **Step 3: Update `docs/scenarios.md`**

The scenario list becomes "R1–R5", plus R5's description.

- [ ] **Step 4: Commit**

```bash
git add scenarios docs/scenarios.md test/unit
git commit -m "test: scenario R5 accepts a linked brain offer"
```

The live R5 run happens on the release alpha (docs/releasing.md), not in this PR.

---

### Task 6: Breakdowns, full check, PR

**Files:**
- Modify: `docs/plan/v1-breakdown.md` (chunk 17 status paragraph); `docs/plan/v0-breakdown.md` (tick the chunk 4 minor and the chunk 9 minor with "(Fixed in chunk 17.)")

- [ ] **Step 1: Update both breakdowns.** Chunk 17 status: "Code done: `mount` reports unmounted `links_to` brains through the registry and the ask skill offers them; R5 runs on the next alpha."
- [ ] **Step 2: Full check**

Run: `npm run typecheck && npx vitest run && git diff --stat origin/main`
Expected: all green, and no whole-file rewrites in the stat.

- [ ] **Step 3: Commit, push, open the PR**

```bash
git add docs/plan
git commit -m "docs: chunk 17 status; tick the chunk 4 and chunk 9 minors"
git push -u origin chunk-17-links-to-offer
gh pr create --base main --title "Chunk 17: links_to mount offer"
```

The PR description:
- links the design and this plan, and the two minors it closes;
- says the README was checked and updated;
- lists the R5 live run as the open manual check.

End it with the 🤖 Generated with [Claude Code](https://claude.com/claude-code) line.
