# Fix Data-Loss and Safety Bugs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix five confirmed safety bugs: detached-HEAD data loss on unmount, missing reserved-id guard on unmount, symlink write-through in brain upgrades and render record, and fail-open validation in brain upgrade planning.

**Architecture:** Each bug is fixed independently in its own module with a failing test first (TDD). The fixes are small, targeted changes that follow existing patterns in the codebase (e.g., `throughLink` for symlink checks, `CliError` for user-facing errors).

**Tech Stack:** TypeScript (ESM), Node 22+, Vitest, Zod

**Spec:** [docs/spec.md](../../spec.md) sections 4 (workspace), 5.9 (brain upgrade), 7.2 (writing to brains), 9.3 (platforms)

## Global Constraints

- Files keep LF line endings (`.gitattributes`); a small edit must not show as a whole-file rewrite in `git diff --stat`.
- `npm run typecheck` and `npx vitest run` must be green before pushing.
- Every change reaches `main` through a pull request; branch from fresh `main`.
- Conventional commit prefixes: `fix:`, `test:`, `chore:`.
- Windows and Linux are first-class; symlink tests may need `ctx.skip()` on platforms where symlink creation fails.

## Review Focus

1. **Detached HEAD with unpushed commits** — a user checks out a commit directly (not on a branch), commits work, then runs `unmount`. Expected: unmount refuses. Current: silently deletes the work. *Test: Task 1.*
2. **Hand-edited mesh.yaml with `id: personal`** — a user adds a mount entry with the reserved id `personal`. Expected: `unmount personal` refuses. Current: deletes `brains/personal/`. *Test: Task 2.*
3. **Symlinked `brain.yaml` or `types/` in a shared brain** — a malicious or accidental symlink points outside the clone. Expected: upgrade refuses to write through it. Current: writes through the symlink. *Test: Task 3.*
4. **Symlinked `.mesh/` directory** — `.mesh/render.json` path goes through a symlink. Expected: render refuses to write the record. Current: writes through. *Test: Task 4.*
5. **Malformed `types/*.yaml` during brain upgrade** — a type definition that doesn't parse. Expected: upgrade fails with a clear error. Current: silently skips the definition and proceeds. *Test: Task 5.*

---

### Task 1: Fix detached-HEAD detection in `unsavedWork`

**Files:**
- Modify: `src/commands/mount.ts`
- Test: `test/unit/commands/mount.test.ts`

**Interfaces:**
- Consumes: `git()` helper from `src/git.ts`, `unsavedWork()` internal function
- Produces: `unsavedWork()` returns a non-null reason when the clone has a detached HEAD with commits not on any remote

- [ ] **Step 1: Write the failing test**

Add to `test/unit/commands/mount.test.ts` inside the `unmount` describe block:

```typescript
it('protects detached-HEAD commits', async () => {
  const root = await fullWorkspace();
  const dir = join(root, 'brains', 'brain-handbook');
  // Create a commit on a detached HEAD
  await git(dir, 'checkout', '--detach', 'HEAD');
  await writeFiles(dir, { 'areas/ci/detached-work.md': '---
type: note
summary: Detached work
updated: 2026-12-23
---
' });
  await git(dir, 'add', '-A');
  await git(dir, 'commit', '-q', '-m', 'detached work');
  // Return to the branch so the clone looks clean
  await git(dir, 'checkout', '-');
  // The detached commit is now unreachable from any branch
  await expect(unmount(root, 'brain-handbook')).rejects.toThrow(/commits that are on no remote branch|detached/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/unit/commands/mount.test.ts -t "protects detached-HEAD commits"`
Expected: FAIL — unmount succeeds (no error thrown) because `git log --branches --not --remotes` doesn't see the detached commit.

- [ ] **Step 3: Fix `unsavedWork` in `src/commands/mount.ts`**

Change the `ahead` check from:
```typescript
const ahead = await git(dir, ['log', '--branches', '--not', '--remotes', '--oneline']);
```
to also include HEAD:
```typescript
const ahead = await git(dir, ['log', '--branches', 'HEAD', '--not', '--remotes', '--oneline']);
```

The `HEAD` reflog entry ensures detached-HEAD commits are included. Update the error message to mention detached HEAD explicitly if the existing message doesn't cover it.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run test/unit/commands/mount.test.ts -t "protects detached-HEAD commits"`
Expected: PASS

- [ ] **Step 5: Run full mount test suite**

Run: `npx vitest run test/unit/commands/mount.test.ts`
Expected: all PASS

- [ ] **Step 6: Commit**

```bash
git add src/commands/mount.ts test/unit/commands/mount.test.ts
git commit -m "fix: unmount detects detached-HEAD commits as unsaved work"
```

---

### Task 2: Guard `unmount` against reserved id `personal`

**Files:**
- Modify: `src/commands/mount.ts`
- Test: `test/unit/commands/mount.test.ts`

**Interfaces:**
- Consumes: `readMounts()` from workspace loading
- Produces: `unmount` throws `CliError` with `ErrorCode.Usage` when `id === 'personal'`

- [ ] **Step 1: Write the failing test**

Add to `test/unit/commands/mount.test.ts` inside the `unmount` describe block:

```typescript
it('refuses to unmount personal', async () => {
  const root = await fullWorkspace();
  // Hand-edit mesh.yaml to add a mount with the reserved id
  const meshPath = join(root, 'mesh.yaml');
  const mesh = await readFile(meshPath, 'utf8');
  await writeFile(meshPath, mesh.replace('mounts:', 'mounts:\n  - id: personal\n    mode: contribute'), 'utf8');
  await expect(unmount(root, 'personal', { force: true })).rejects.toThrow(/personal|reserved|cannot unmount/);
  // The personal brain folder must still exist
  expect(await exists(join(root, 'brains', 'personal'))).toBe(true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/unit/commands/mount.test.ts -t "refuses to unmount personal"`
Expected: FAIL — unmount succeeds and deletes `brains/personal/`.

- [ ] **Step 3: Add guard in `unmountCommandFor` in `src/commands/mount.ts`**

After the `mount === undefined` check, add:
```typescript
if (id === 'personal') throw new CliError(ErrorCode.Usage, 'personal is the workspace brain, not a mount; it cannot be unmounted', ExitCode.Usage);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run test/unit/commands/mount.test.ts -t "refuses to unmount personal"`
Expected: PASS

- [ ] **Step 5: Run full mount test suite**

Run: `npx vitest run test/unit/commands/mount.test.ts`
Expected: all PASS

- [ ] **Step 6: Commit**

```bash
git add src/commands/mount.ts test/unit/commands/mount.test.ts
git commit -m "fix: unmount refuses the reserved id personal"
```

---

### Task 3: Add symlink protection to `upgradeBrainOnDisk` writes

**Files:**
- Modify: `src/brain/upgrade.ts`
- Test: `test/unit/brain/upgrade-undo.test.ts` (or create `test/unit/brain/upgrade-symlink.test.ts`)

**Interfaces:**
- Consumes: `BrainModel.symlinks` from `src/workspace/load.ts`, `throughLink` pattern from `src/render/workspace.ts`
- Produces: `upgradeBrainOnDisk` throws `CliError` when a write path or its parent is a symlink

- [ ] **Step 1: Write the failing test**

Create `test/unit/brain/upgrade-symlink.test.ts`:

```typescript
import { join } from 'node:path';
import { symlink, writeFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { upgradeBrainOnDisk } from '../../../src/brain/upgrade.js';
import { fullWorkspace, writeFiles } from '../../helpers/workspace.js';
import { tempDir } from '../../helpers/paths.js';

describe('upgradeBrainOnDisk symlink protection', () => {
  it('refuses to write through a symlinked brain.yaml', async (ctx) => {
    const root = await fullWorkspace();
    const outside = await tempDir();
    await writeFile(join(outside, 'evil.yaml'), 'id: evil\n', 'utf8');
    const brainDir = join(root, 'brains', 'brain-team-platform');
    try {
      await symlink(join(outside, 'evil.yaml'), join(brainDir, 'brain.yaml'), 'file');
    } catch {
      ctx.skip('symlinks not available on this platform');
    }
    await expect(upgradeBrainOnDisk(root, 'brain-team-platform', 2, { write: true }))
      .rejects.toThrow(/symlink|symbolic link/);
    // The outside file must be unchanged
    expect(await readFile(join(outside, 'evil.yaml'), 'utf8')).toBe('id: evil\n');
  });

  it('refuses to write through a symlinked types/ directory', async (ctx) => {
    const root = await fullWorkspace();
    const outside = await tempDir();
    const brainDir = join(root, 'brains', 'brain-team-platform');
    try {
      await symlink(outside, join(brainDir, 'types'), 'junction');
    } catch {
      ctx.skip('symlinks not available on this platform');
    }
    await expect(upgradeBrainOnDisk(root, 'brain-team-platform', 2, { write: true }))
      .rejects.toThrow(/symlink|symbolic link/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/unit/brain/upgrade-symlink.test.ts`
Expected: FAIL — upgrade writes through the symlink without error.

- [ ] **Step 3: Add symlink check in `upgradeBrainOnDisk` in `src/brain/upgrade.ts`**

Before the write loop, add a check that each write path is not a symlink and no parent directory is a symlink. Use the `b.symlinks` array from the brain model and/or an `lstat` check. The pattern from `src/render/workspace.ts` `throughLink()` is the reference:

```typescript
// Before the write loop:
for (const path of writes.keys()) {
  const abs = join(dir, ...path.split('/'));
  // Check each path segment for symlinks
  const parts = path.split('/');
  for (let i = 1; i <= parts.length; i++) {
    const segment = join(dir, ...parts.slice(0, i));
    const s = await lstat(segment).catch(() => null);
    if (s?.isSymbolicLink()) {
      throw new CliError(ErrorCode.Internal, `refusing to write through symbolic link: brains/${id}/${parts.slice(0, i).join('/')}`, ExitCode.Software);
    }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run test/unit/brain/upgrade-symlink.test.ts`
Expected: PASS

- [ ] **Step 5: Run full brain test suite**

Run: `npx vitest run test/unit/brain/`
Expected: all PASS

- [ ] **Step 6: Commit**

```bash
git add src/brain/upgrade.ts test/unit/brain/upgrade-symlink.test.ts
git commit -m "fix: brain upgrade refuses to write through symlinks"
```

---

### Task 4: Add symlink protection to `render.json` write

**Files:**
- Modify: `src/render/workspace.ts`
- Test: `test/unit/render/workspace.test.ts`

**Interfaces:**
- Consumes: `throughLink()` internal function (already exists at line 267)
- Produces: `renderWorkspace` skips writing `render.json` and emits `W_RENDER_PATH_TAKEN` warning when `.mesh/` is a symlink

- [ ] **Step 1: Write the failing test**

Add to `test/unit/render/workspace.test.ts`:

```typescript
it('never writes render.json through a symlinked .mesh', async (ctx) => {
  const root = await fullWorkspace();
  const outside = await tempDir();
  await writeFiles(outside, { 'sentinel.txt': 'do not overwrite\n' });
  // Replace .mesh with a symlink to the outside dir
  await rm(join(root, '.mesh'), { recursive: true, force: true });
  try {
    await symlink(outside, join(root, '.mesh'), 'junction');
  } catch {
    ctx.skip('symlinks not available on this platform');
  }
  const r = await renderWorkspace(root);
  // The outside directory must not contain render.json
  expect(await exists(join(outside, 'render.json'))).toBe(false);
  expect(await read(outside, 'sentinel.txt')).toBe('do not overwrite\n');
  expect(r.warnings).toContainEqual(expect.objectContaining({ code: 'W_RENDER_PATH_TAKEN' }));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/unit/render/workspace.test.ts -t "never writes render.json through a symlinked .mesh"`
Expected: FAIL — `render.json` is written into the outside directory through the symlink.

- [ ] **Step 3: Add `throughLink` check before writing `render.json` in `src/render/workspace.ts`**

At the `render.json` write site (around line 510), wrap the write with a `throughLink` check matching the pattern used for render entries at line 396:

```typescript
if (doWrite && (await readText(abs(RECORD_PATH))) !== recordText) {
  if (await throughLink(root, RECORD_PATH)) {
    warnings.push({ code: 'W_RENDER_PATH_TAKEN', message: `.mesh/render.json is a symbolic link; not writing the render record` });
  } else {
    try {
      await mkdir(dirname(abs(RECORD_PATH)), { recursive: true });
      await writeFile(abs(RECORD_PATH), recordText, 'utf8');
      written.push(RECORD_PATH);
    } catch (err) {
      warnings.push({ code: 'W_WRITE_FAILED', message: `could not write ${RECORD_PATH}: ${reason(err)}` });
    }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run test/unit/render/workspace.test.ts -t "never writes render.json through a symlinked .mesh"`
Expected: PASS

- [ ] **Step 5: Run full render test suite**

Run: `npx vitest run test/unit/render/`
Expected: all PASS

- [ ] **Step 6: Commit**

```bash
git add src/render/workspace.ts test/unit/render/workspace.test.ts
git commit -m "fix: render record write refuses symlinked .mesh path"
```

---

### Task 5: Make brain upgrade validation fail closed on parse errors

**Files:**
- Modify: `src/types/upgrade.ts`
- Test: `test/unit/types/upgrade.test.ts`

**Interfaces:**
- Consumes: `parseDefinition()` from `src/types/definition.ts`
- Produces: `planBrainUpgrade` returns `{ ok: false, collisions: [...] }` when a type definition fails to parse, instead of silently skipping it

- [ ] **Step 1: Write the failing test**

Add to `test/unit/types/upgrade.test.ts`:

```typescript
it('an unparseable type definition fails the upgrade', async () => {
  const root = await fullWorkspace();
  const brainDir = join(root, 'brains', 'brain-team-platform');
  // Write a malformed type definition
  await writeFiles(root, {
    'brains/brain-team-platform/brain.yaml': (await readFile(join(brainDir, 'brain.yaml'), 'utf8')).replace('schema: 1', 'schema: 2'),
    'brains/brain-team-platform/types/bad.yaml': 'fields: [this is not valid yaml for a definition\n  broken',
  });
  const ws = await loadWorkspace(root);
  const b = ws.brains.find((x) => x.id === 'brain-team-platform')!;
  const plan = planBrainUpgrade(b, 3);
  expect(plan.ok).toBe(false);
  if (!plan.ok) {
    expect(plan.collisions.some((c) => c.includes('bad.yaml'))).toBe(true);
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/unit/types/upgrade.test.ts -t "an unparseable type definition fails the upgrade"`
Expected: FAIL — `plan.ok` is `true` because the parse error is silently skipped.

- [ ] **Step 3: Fix `planBrainUpgrade` in `src/types/upgrade.ts`**

At both locations where `if (!def.ok) continue;` appears (around lines 100 and 119), change to collect the parse error as a collision:

```typescript
const def = parseDefinition(text, { extension: old !== undefined });
if (!def.ok) {
  collisions.push(`${path}: ${def.error}`);
  continue;
}
```

Apply the same change in the schema-3 relation check loop (the second `if (!def.ok) continue;`).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run test/unit/types/upgrade.test.ts -t "an unparseable type definition fails the upgrade"`
Expected: PASS

- [ ] **Step 5: Run full types test suite**

Run: `npx vitest run test/unit/types/`
Expected: all PASS

- [ ] **Step 6: Run typecheck and full test suite**

Run: `npm run typecheck && npx vitest run`
Expected: all green

- [ ] **Step 7: Commit**

```bash
git add src/types/upgrade.ts test/unit/types/upgrade.test.ts
git commit -m "fix: brain upgrade fails closed on unparseable type definitions"
```

---

## Self-Review

**1. Spec coverage:** All five bugs map to spec sections: 7.2 (writing to brains — unmount safety), 5.9 (brain upgrade — validation and write safety), 9.3 (platforms — symlink handling). Each has a dedicated task.

**2. Step scan:** Each step is one action with a checkable result. Test steps include exact assertions. Code steps give exact signatures and file locations. No step carries more than one action.

**3. Type consistency:** `CliError`, `ErrorCode`, `ExitCode` are used consistently across tasks. `throughLink` pattern is referenced from its existing location. `planBrainUpgrade` return type `{ ok: boolean, collisions: string[] }` is consistent.

**4. Review Focus:** All five items from the Review Focus section have corresponding tests in their owning tasks.

**5. Proportion:** The plan is proportional to the spec — five small, targeted fixes with tests. No task is a transcript of the implementation.
