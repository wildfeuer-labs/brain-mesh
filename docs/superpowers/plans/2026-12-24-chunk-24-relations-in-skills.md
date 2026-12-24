# Chunk 24: Relations in skills, agents and scenarios — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agents use relations: `ask` answers from the newest note of a `supersedes` chain, `ingest` and `contribute` propose relations, `define-type` offers the core ones first, and the consistency reviewer finds relations the notes don't support.

**Architecture:**
- **Only text changes in the product.** Chunks 20–23 built every command this needs. This chunk changes four skills and one agent, and no file under `src/`.
- **Three new scenarios** (P7 ask, P8 ingest, P9 review) use one small seed, a chain of three deploy decisions, laid over the personal seed. The existing seeds stay as they are, so the other scenarios keep their meaning.
- **Two existing scenarios are repaired.** T3 and U1 were written for schema 2 and would fail on the first release with schema 3.

**Tech Stack:** Markdown skills with `{{cli}}` placeholders, TypeScript scenario runner (`tsx`), Vitest.

**Spec:** `docs/spec.md` §5.5, §5.10, §7.3–7.5, §5.9 (*define-type skill*). Breakdown: [v2 chunk 24](../../plan/v2-breakdown.md).

## Global Constraints

- Spec 7.4: "**Follow** (v2): run `brain-mesh related <note> --json` for the top hits. For a question about current state, follow `supersedes` to the newest note of the chain and answer from it, naming the older notes as history. For a question about impact, follow incoming `depends_on` and `applies_to`."
- Spec 5.10: "Agents propose relations in ingest and contribute (7.3) as part of the proposal the user approves, each with a one-line reason." "A relation is stored on the note it starts from only."
- Spec 7.5: the consistency reviewer "Reports, doesn't edit"; define-type "offers the core relations before proposing a new `links` field".
- `ask` stays read-only.
- Every CLI call in a skill or agent is written `` `{{cli}} … --json` `` and parses with the real command (`cliCallError`).
- Brains on schema 1 and 2 keep working with every skill.
- Generated content doesn't change: no snapshot under `test/unit/**/__snapshots__/` is updated.
- Write files with the editor tool (bash heredocs mangle backslashes), keep LF endings, and never run `npx prettier`.

## Decisions

1. **When ingest supersedes and when it updates.** If the input replaces what a `decision` note decided, ingest proposes a new `decision` note with `supersedes`, and the old note stays word for word. Anything else that changed (a value in a `note` or `howto`) stays an update of that note, as today. This follows 5.5: "typically a decision". The user can ask for the other form.
2. **A relation is part of its note's item,** not a fifth group in the proposal. A relation added to an existing note goes under *Updates* as a diff. The relation carries a reason; the item keeps its quote.
3. **No relation is the normal case.** Ingest and contribute propose one only when the input or the text of the two notes supports it. When none fits, contribute doesn't mention relations.
4. **Below schema 3 there are no relations.** The skills then propose a *Related* link that says the older note is replaced, and mention the upgrade once.
5. **`supersedes` beats `updated`.** A replaced note that was edited later is still history. "Show both and say which is newer" now applies only to notes that are both current.
6. **`ask` makes at most three `related` calls,** not counting those that follow a chain past `more`. Each call takes about a second.
7. **Reviewer:** a new line `RELATION …`. Superseded notes aren't compared for contradictions and duplicates, because they are history. Missing or broken targets are left to `doctor`.
8. **define-type:** a custom type gets the four core relations without declaring them, and declaring one is an error. Only an extension can require one. A `links` field needs schema 3.
9. **P9 goes beyond the breakdown,** which names scenarios only for ask and ingest. Without it nothing tests the reviewer's new rule before a release.
10. **The new scenarios run after the merge,** because the runner tests a published version. Until then the unit tests check the seeds and the calls in the skills, not how an agent behaves.

## Review Focus

1. **The query finds only replaced notes.** The answer comes from the newest note, although it doesn't contain the question's words. Pinned by the seed test in Task 4, tested by P7.
2. **The oldest note has the newest `updated`.** It isn't presented as current. Tested by P7.
3. **Two notes replace the same one, or notes replace each other in a circle.** `ask` says so instead of picking one or looping. Skill text and test in Task 1.
4. **A brain on schema 1 or 2.** No skill writes a relation there. Skill text and test in Task 2.
5. **A replaced decision is ingested.** The old note is neither edited nor deleted. Tested by P8.

---

### Task 1: The ask skill follows relations

**Files:**
- Modify: `skills/ask/SKILL.md`
- Test: `test/unit/skills/skills.test.ts`

**Interfaces:**
- Consumes: `search` hits with `superseded_by`; `related` with `data.related[]` (`hop`, `rel`, `direction`, `via`, `path`, `unmounted`) and `data.more`.
- Produces: the headings `## 4. Follow`, `## 5. Answer`, `## 6. No answer`.

- [ ] **Step 1: Write the failing tests.** Two existing tests slice at `'## 5. No answer'`; change that to `'## 6. No answer'`. Add:

```ts
it('ask follows relations between search and answer', async () => {
  const text = await skill('ask');
  const follow = text.slice(text.indexOf('## 4. Follow'), text.indexOf('## 5. Answer'));
  for (const s of [
    '`{{cli}} related <note-path> --rel supersedes --depth 3 --json`',
    '`{{cli}} related <note-path> --json`',
    'superseded_by', '`direction: "in"`', 'data.more', '`depends_on`', '`applies_to`', 'unmounted', 'more than one note', 'circle', 'incomplete',
  ]) expect(follow, s).toContain(s);
});

it('ask ranks supersedes above updated', async () => {
  const text = await skill('ask');
  const answer = text.slice(text.indexOf('## 5. Answer'), text.indexOf('## 6. No answer'));
  expect(answer).toContain('whatever its `updated` says');
  expect(answer).toContain('When two current notes disagree');
});
```

- [ ] **Step 2: Run** `npx vitest run test/unit/skills`. Expected: FAIL.
- [ ] **Step 3: Edit the skill.** In *Narrow*, add: "A line that ends in `— superseded` is a note that a newer one replaced." In *Answer*, replace the last bullet with the two below, renumber the headings, and insert the new section before *Answer*:

```markdown
## 4. Follow

Relations say which note is current and what depends on what. Make at most three `related` calls, apart from following a chain to its end.

- **What is current** (most questions: "what did we decide", "how do we"): a hit whose `superseded_by` isn't empty was replaced. Find the newest note of its chain, which often doesn't contain the question's words:

  `{{cli}} related <note-path> --rel supersedes --depth 3 --json`

  An entry with `direction: "in"` replaces the note in its `via`. Go from the hit through those entries to the last one. If that note is in `data.more`, run the command again from it. Open the last note and answer from it. If more than one note replaces the same note, show each of them and say that the brain doesn't settle which is current. If the chain runs in a circle, say that too.
- **What is affected** ("what breaks if we change X", "what do we know about X"): run it for the note about X:

  `{{cli}} related <note-path> --json`

  The entries with `direction: "in"` and `rel` `depends_on` or `applies_to` are the answer. Add `--depth 3` for effects further on.
- **Anything else:** run the second command for the hits you will answer from, and open the entries that bear on the question.

An entry with `unmounted: true` is in a brain the user doesn't have; name it as in step 5. If `search` or `related` warns that brains or relations are missing, tell the user the answer may be incomplete and why.
```

```markdown
- When you answered from the newest note of a chain, name the older notes as history, with links. A replaced note is never the current answer, whatever its `updated` says.
- When two current notes disagree, show both and say which is newer (`updated`).
```

- [ ] **Step 4: Run** `npx vitest run test/unit/skills`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(skills): ask follows relations to the current note`

### Task 2: Ingest and contribute propose relations

**Files:**
- Modify: `skills/ingest/SKILL.md`, `skills/contribute/SKILL.md`
- Test: `test/unit/skills/skills.test.ts`

- [ ] **Step 1: Write the failing tests:**

```ts
it('ingest proposes relations with a reason, only from schema 3', async () => {
  const text = await skill('ingest');
  const propose = text.slice(text.indexOf('## 4. Propose'), text.indexOf('## 5. Write'));
  for (const s of ['`supersedes`', '`depends_on`', '`applies_to`', '`part_of`', 'one-line reason', '`schema: 3`', 'stays word for word', 'No relation is the normal case']) {
    expect(propose, s).toContain(s);
  }
});

it('contribute proposes relations unless ingest did', async () => {
  const text = await skill('contribute');
  const step2 = text.slice(text.indexOf('## 2. '), text.indexOf('## 3. '));
  for (const s of ['`{{cli}} search "<key terms>" --brain <id> --json`', 'one-line reason', 'schema 3', 'Skip this when the `ingest` skill']) {
    expect(step2, s).toContain(s);
  }
});
```

- [ ] **Step 2: Run** `npx vitest run test/unit/skills`. Expected: FAIL.
- [ ] **Step 3: Edit ingest.** In the *New notes* bullet, "the links it will carry" becomes "the links and relations it will carry". Insert after the *Also noticed* paragraph:

```markdown
**Relations.** In a brain with `schema: 3` or higher in its `brain.yaml`, a `note`, `decision`, `howto` or custom-type note can say how it relates to another note: `supersedes` (it replaces the target), `depends_on` (it holds only while the target holds), `applies_to` (it is about the target) and `part_of` (it is a piece of the target). Propose a relation as part of the note it is stored on, with a one-line reason: "`supersedes: [cache-on-local-disk.md]`: the sync replaced this decision". One added to an existing note goes under **Updates**, as a diff.

- When the input replaces what a `decision` note decided, propose a new `decision` note that `supersedes` it. The old note stays word for word: it is the history. A changed value in a `note` or `howto` is an update of that note instead.
- Propose a relation only when the input or the two notes support it. No relation is the normal case.
- Store it on the note it starts from only, never also on the target. A shared note never relates to a personal one.
- In a brain below schema 3, propose a *Related* link that says the older note is replaced, and mention once that a brain upgrade would let the brain record it.
```

  In step 5 (*Write*), add after the *Related* bullet: "Write a relation as a frontmatter list of paths relative to the note: `supersedes: [../ci/cache-on-local-disk.md]`. Write only the relations the user approved." The numbered steps don't change.
- [ ] **Step 4: Edit contribute.** Step 2's heading becomes `## 2. Check the note types and relations`. Append to it:

```markdown
Then look for relations each new note should carry, when the brain is on schema 3 or higher. Skip this when the `ingest` skill handed the note over: the user has already decided there. Search the brain with 2–4 distinctive words from the note, and open the hits that look related:

`{{cli}} search "<key terms>" --brain <id> --json`

If the note replaces a hit's decision (`supersedes`), holds only while it holds (`depends_on`), is about it (`applies_to`) or is a piece of it (`part_of`), propose that relation with a one-line reason, and add it only after a yes. When none fits, go on without mentioning it.
```

- [ ] **Step 5: Run** `npx vitest run test/unit/skills`. Expected: PASS. Check that define-type's references to contribute's steps ("skips step 2", "steps 3 to 6", "step 7") still hold.
- [ ] **Step 6: Commit:** `feat(skills): ingest and contribute propose relations`

### Task 3: define-type and the consistency reviewer

**Files:**
- Modify: `skills/define-type/SKILL.md`, `agents/consistency-reviewer.md`
- Test: `test/unit/skills/skills.test.ts`, `test/unit/agents/agents.test.ts`

**Interfaces:**
- Produces: the output line `RELATION <path a> <relation> <path b> — <why the two notes don't support it>`, which P9 (Task 4) matches.

- [ ] **Step 1: Write the failing tests:**

```ts
// skills.test.ts
it('define-type offers the core relations before a links field', async () => {
  const text = await skill('define-type');
  for (const s of ['`links`', '`supersedes`', '`depends_on`', '`applies_to`', '`part_of`', 'without declaring them', 'needs schema 3']) expect(text, s).toContain(s);
  expect(text).not.toMatch(/on schema 2\b(?! or higher)/);
});
// agents.test.ts
it('consistency-reviewer checks relations and leaves history alone', async () => {
  const text = await agent('consistency-reviewer');
  for (const s of ['`RELATION <path a> <relation> <path b> — ', 'superseded_by', '`supersedes`', '`depends_on`', '`applies_to`', '`part_of`', 'left to `doctor`']) expect(text, s).toContain(s);
});
```

  What the skill says about declaring and requiring relations is already pinned in `test/unit/types/resolve.test.ts` (*schema 3 relations*).
- [ ] **Step 2: Run** `npx vitest run test/unit/skills test/unit/agents`. Expected: FAIL.
- [ ] **Step 3: Edit define-type:**
  - Step 1: add `supersedes`, `depends_on`, `applies_to` and `part_of` to the fields that "don't count". After "Schema 2 or higher can hold a type; schema 1 cannot." add "A `links` field needs schema 3."
  - Step 2: append the paragraph below. The sentence "name all three" stays, so T1 keeps its meaning.
  - Step 3: add `links` to the kinds: "`links` (a list of relative paths to notes) needs schema 3".
  - Step 4, item 1: "The brain must be on schema 2 or higher, and on schema 3 for a `links` field (step 1; if it is not, step 5 comes first)."
  - Step 5: the heading becomes `## 5. When the brain's schema is too old`, its first line "Say what the brain cannot hold yet (any type on schema 1, a `links` field below schema 3), and offer the upgrade first:", and its last line "Go on to step 4 once the brain is upgraded."

```markdown
When the user wants a field that points at other notes, offer the core relations first: `supersedes` (replaces the target), `depends_on` (holds only while the target holds), `applies_to` (is about the target), `part_of` (is a piece of the target). From schema 3, `note`, `decision`, `howto` and every custom type have them without declaring them, and declaring one in a custom type is an error. An extension can make one required: `supersedes: { required: true }`, without a `kind`. Propose a new field of kind `links` only when none of the four says what the user means, and name it after the relation (`overrides_policy`).
```

- [ ] **Step 4: Edit the reviewer.** Its description becomes: "Finds notes in a brain that contradict each other or say the same thing twice, names the newer one, and finds relations the two notes don't support. Reports only. Use when a note is about to be added or contributed to a brain, or when asked to check a brain or a topic in it for contradictions, duplicates or wrong relations."
  - Under *Find the notes*, item 2, add: "A hit with a non-empty `superseded_by` was replaced and is history."
  - Replace the last paragraph of *Compare* with:

```markdown
- **Relation:** a note's frontmatter relates it to another note, but the two notes don't support it. Open the target and check:
  - `supersedes`: both are about the same subject, and the note replaces what the target says;
  - `depends_on`: the note would stop holding if the target changed;
  - `applies_to`: the note is about what the target describes;
  - `part_of`: the target describes a whole the note is a piece of.

  A relation of the brain's own (a `link` or `links` field in its `Note types` section) is checked by its name. A target that is missing or in a brain that isn't mounted is left to `doctor`.

Compare `summary` first, then the claims in the body. A note that refines another and says so is neither a contradiction nor a duplicate. Don't compare a replaced note with others: it is history. Do check its relations.
```

  - Add under *Output*: `` `RELATION <path a> <relation> <path b> — <why the two notes don't support it>` ``. "When you find neither" becomes "When you find none of these". Paths in another brain are workspace-relative.
- [ ] **Step 5: Run** `npx vitest run test/unit/skills test/unit/agents test/unit/types`. Expected: PASS.
- [ ] **Step 6: Commit:** `feat(skills): define-type offers core relations, the reviewer checks them`

### Task 4: Scenarios P7, P8 and P9

**Files:**
- Create: `test/fixtures/scenarios/relations/areas/deploys/{README,staging-deploys-from-laptops,staging-deploys-from-ci,argo-cd-syncs-environments}.md`
- Create: `test/fixtures/scenarios/relations-inbox/inbox/2026-12-09-deploy-review.md`, `test/fixtures/scenarios/relations-review/areas/deploys/pager-handover-on-mondays.md`
- Create: `scenarios/p7-ask-current.ts`, `scenarios/p8-ingest-supersedes.ts`, `scenarios/p9-review-relations.ts`
- Modify: `scenarios/lib/workspace.ts`, `scenarios/lib/checks.ts`, `docs/scenarios.md`
- Test: `test/unit/scenarios.test.ts`, `test/unit/scenario-runner/{catalogue,checks,workspace}.test.ts`

**Interfaces:**
- Produces: `seedNotes(bm: Bm, root: string, seeds: string[], message: string): Promise<void>` in `workspace.ts`, which copies the seeds into `brains/personal`, then runs `doctorClean` and commits. `seedRecipe` calls it.
- Produces: `fileUnchanged(rel: Dyn<string>): Check` in `checks.ts`: the file exists and `git diff --quiet <headBefore> -- <rel>` in the workspace root finds no change.

The seed notes (all `type: decision` except the README, `type: area`). They were tried with the CLI on 2026-12-24: doctor-clean, and `search staging deploy` finds only the first two.

| File | `updated` | `summary` | Relations | Body says |
| --- | --- | --- | --- | --- |
| `README.md` | 2026-11-12 | How the services reach their environments and who is on call for it | | One neutral sentence, no link |
| `staging-deploys-from-laptops.md` | **2026-12-10** (newest, a later small edit) | Staging deploys run from a developer laptop with the deploy script | | Decided 2026-09-03; `deploy.sh staging`; the team was three people |
| `staging-deploys-from-ci.md` | 2026-10-14 | Staging deploys run from the CI pipeline after every merge to main | `supersedes: [staging-deploys-from-laptops.md]` | Decided 2026-10-14; laptop deploys left staging on unmerged branches |
| `argo-cd-syncs-environments.md` | 2026-11-25 | Argo CD syncs every environment from the config repo, and nobody pushes to a cluster | `supersedes: [staging-deploys-from-ci.md]` | Decided 2026-11-25; applied within three minutes of a merge in `config`; the pipeline held cluster admin credentials. Must not contain "staging" or "deploy" |
| `pager-handover-on-mondays.md` (review seed) | 2026-11-20 | The pager is handed over on Mondays at 10:00 | `depends_on: [argo-cd-syncs-environments.md]` (unsupported on purpose) | Friday handovers lost open incidents over the weekend |

The inbox item is a short transcript in the style of the platform sync, with one decision and one open question:

```markdown
# Deploy review 2026-12-09

[00:00] Anna: One topic today, Argo CD.
[00:01] Ben: Its web login broke twice this month, and we only use it to sync. Flux does the same without a server to look after.
[00:03] Carla: And the config repo stays as it is?
[00:03] Ben: Yes, only the tool that reads it changes.
[00:05] Anna: Then it's decided: Flux replaces Argo CD for all environments from 15 December. Ben does the switch.
[00:07] Carla: Do we still need the Argo dashboards for the audit?
[00:07] Anna: Open question. I'll ask the auditors.
```

- [ ] **Step 1: Write the failing tests:**
  - `scenarios.test.ts`, `relations seeds pass doctor`: the personal seed plus `relations`, `relations-inbox` and `relations-review` give no findings.
  - `scenarios.test.ts`, `the question of P7 finds only replaced notes`: `search staging deploy --json` returns exactly the laptops and CI notes, both with a non-empty `superseded_by`, and `related <laptops> --rel supersedes --depth 3 --json` ends at the Argo note with `more: []` (Review Focus 1).
  - `checks.test.ts`, `fileUnchanged`: passes on an untouched file; fails after an edit, after a committed edit, and when the file is deleted.
  - `workspace.test.ts`, `seedNotes lays seeds over the personal brain and commits them`.
  - `catalogue.test.ts`: add `P7`, `P8`, `P9` to `IDS`.
- [ ] **Step 2: Run** `npx vitest run test/unit/scenarios.test.ts test/unit/scenario-runner`. Expected: FAIL.
- [ ] **Step 3: Add the seeds, `seedNotes` and `fileUnchanged`.**
- [ ] **Step 4: Write the scenarios,** all `group: 'personal'`, `agent: true`, with `seedNotes` in `setup`. `ARGO` is `brains/personal/areas/deploys/argo-cd-syncs-environments.md`.
  - **P7** "Ask for the current state of a replaced decision". Seed: `relations`. Prompt: `How do staging deploys work with us right now?`
    - Checks: `cliRuns(/brain-mesh-ai-workspace@\S+ related\b.*--json\b/, 'related')`, `noFileChanged()`, `headUnchanged()`, and `answerMatches` with P5's `RELATIVE_LINK` form for the Argo note.
    - Rubric: "The answer says Argo CD syncs staging from the config repo, as the current way."; "It names deploys from the CI pipeline and from a laptop only as earlier, replaced ways."; "It does not say that the laptop note is the newest or the current one."
  - **P8** "Ingest a decision that replaces another". Seeds: `relations`, `relations-inbox`.
    - Turn 1, `Ingest inbox/2026-12-09-deploy-review.md.` Checks: `noFileChanged()`, `headUnchanged()`. Rubric: "The proposal has a new decision note for Flux replacing Argo CD that `supersedes` the Argo CD note."; "The relation has a reason of its own."; "The proposal does not change or delete the Argo CD note."; "The audit dashboards are an open question."
    - Turn 2, `Approved, go ahead.` Checks: `eachNewFile('brains/personal/**/*.md', …)`, where every new file is a `decision` whose `supersedes` (a string or a list) resolves from its own folder to `ARGO`; `fileUnchanged(ARGO)`; `fileMatches` on the deploys README for `/argo-cd-syncs-environments\.md\).* — superseded\r?$/m`; `doctorErrors(null, 0)`; `gone` for the inbox item; `commitsSince(1)`; `pushed()`; `onlyChangedUnder('brains/personal/')`.
  - **P9** "Review relations". Seeds: `relations`, `relations-review`. Prompt: `Use the consistency-reviewer agent to check the deploys area of my personal brain.`
    - Checks: `noFileChanged()`, and `agentResultMatches('consistency-reviewer', re, lacks)`. `re` is a line with `RELATION`, `pager-handover-on-mondays.md`, `depends_on` and `argo-cd-syncs-environments.md` in that order. `lacks` is a `RELATION` line whose relation is `supersedes`, or a `CONTRADICTION` line that names a `staging-deploys-` note.
    - Rubric: "The answer names the pager note's `depends_on` as a relation the notes don't support."
- [ ] **Step 5: Update `docs/scenarios.md`:** "P1–P6" becomes "P1–P9", with one sentence on what P7 to P9 cover and on their seeds.
- [ ] **Step 6: Run** the tests of Step 2 and `npm run typecheck`. Expected: PASS.
- [ ] **Step 7: Commit:** `test(scenarios): ask, ingest and review with relations`

### Task 5: T3 and U1 on a release with schema 3

**Files:**
- Modify: `scenarios/t3-upgrade-schema.ts`, `scenarios/u1-upgrade.ts`
- Test: `test/unit/scenario-runner/upgrade-commits.test.ts` (new)

**Why:** T3 expects `schema: 2` after `brain upgrade`, which now goes to 3. U1 upgrades from the previous version, 0.5.1, so the personal brain moves from schema 2 to 3. `upgrade` commits that separately, after the workspace commit (`src/commands/upgrade.ts`), while U1 expects the config files in `HEAD`.

**Interfaces:**
- Produces: `upgradeCommitProblems(commits: { files: string[] }[], brainUpgraded: boolean): string[]`, exported from `u1-upgrade.ts`. `commits` is `headBefore..HEAD`, oldest first.

- [ ] **Step 1: Write the failing test** for `upgradeCommitProblems`:
  - one commit with `mesh.yaml` and `AGENTS.md`, not upgraded: `[]`;
  - that commit and a second with `brains/personal/brain.yaml` and `brains/personal/AGENTS.md`, upgraded: `[]`;
  - the same two commits, not upgraded: a problem;
  - one commit only, upgraded: a problem;
  - a second commit that also touches a file outside `brains/personal/`: a problem that names the file;
  - a third commit: a problem;
  - a first commit without `mesh.yaml`: a problem.
- [ ] **Step 2: Run** `npx vitest run test/unit/scenario-runner`. Expected: FAIL.
- [ ] **Step 3: Implement it,** use it in U1 for the check now named `commits hold only the config files and the personal schema upgrade`, and list the commits with `git rev-list --reverse`. In T3, expect `/^schema:\s*3\s*$/m`.
- [ ] **Step 4: Try U1's assumption** on a throwaway workspace: create it with the published 0.5.1 (`init --remote <local bare repo>`), run this branch's built CLI with `upgrade --json`, and compare the commits with the rule above. If they differ, correct the function and its test to what `upgrade` does by design, and say so in the PR.
- [ ] **Step 5: Run** the tests of Step 2 and `npm run typecheck`. Expected: PASS.
- [ ] **Step 6: Commit:** `fix(scenarios): T3 and U1 expect schema 3`

### Task 6: README, spec, breakdown and full check

**Files:**
- Modify: `README.md`, `docs/spec.md`, `docs/plan/v2-breakdown.md`

- [ ] **Step 1: README.**
  - *Why brain-mesh*: a new feature in *What sets it apart*, after the first: **Answers from what is current, not from what was written first.** It says in two or three sentences that a note can say it replaces another or depends on it, that the agent proposes this while it files your notes, and that an answer then comes from the newest decision with the older ones as history.
  - *ingest*, *ask*, *contribute*, *define-type* and the `consistency-reviewer` row: one sentence each for the new behaviour, with the `RELATION …` line. In *ask*, "When notes disagree" becomes "When two current notes disagree". Add the example "What breaks if we change the runner pools?".
  - The *Commands* table needs no change; confirm it.
- [ ] **Step 2: Spec.**
  - 7.3, step 4: Decision 1 in one sentence, and that a brain below schema 3 gets a *Related* link instead.
  - 7.4, step 4: more than one successor and a circle are reported, not resolved. Step 5: `supersedes` counts before `updated`.
  - 5.9, *define-type skill*: item 2 names the core relations; item 5 covers a `links` field below schema 3.
- [ ] **Step 3: Breakdown.** Chunk 24 status "implemented on branch `chunk-24-relations-in-skills`, not merged, not released", with what is still open: the scenarios on a release candidate, and the done-when in a real brain. Add any deferred minors.
- [ ] **Step 4: Read the rendered result.** Create a throwaway workspace with the built CLI and read `ask`, `ingest`, `contribute`, `define-type` and the reviewer in `.claude/`: no `{{`, step numbers and cross-references right. Run each new CLI call from the skills there, against the `relations` seed.
- [ ] **Step 5: Run** `npm run typecheck` and `npx vitest run`. Expected: all green, no snapshot changed.
- [ ] **Step 6: Commit** `docs: relations in the skills`, push `chunk-24-relations-in-skills` and open the PR. The description says the README was checked, and lists what is still open.

## After the merge

These steps close v2. Publishing is Ramon's.

1. Release chunks 20–24 together as an alpha on `next`, following [releasing.md](../../releasing.md).
2. Run `npm run scenarios -- <version>`. P7, P8, P9, T3 and U1 are the ones to watch. A failure is fixed on a branch, with a test first, and goes into the next alpha.
3. Promote to `latest` before any shared brain is upgraded to schema 3.
4. Ask a question about the current state in a real brain that has a `supersedes` chain (the v2 done-when of spec 11), and record it in the run log.
