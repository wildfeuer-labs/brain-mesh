---
name: contribute
description: Bring approved changes in a shared brain to its team. Check the generated lists, review the changed files against the people policy, show the pull request, and open it only when the user agrees (an unpublished brain gets a direct commit). Use when notes in a shared brain under brains/<id>/ were written and approved and should reach the team, when the user says "contribute", "open a PR for this", "share this with the team" or "share my <note> with <brain>" (a personal note copied to a shared brain), or when the ingest skill hands over a shared target.
---
# Contribute

Run this only after the user approved the content. Shared brains change only through this skill: never commit, branch or push in `brains/<id>/` by hand (the one exception is resolving a conflict, step 7).

## 1. Check the mode

`{{cli}} mounts --json`

Find the brain in `data`:

- `mode: "read"`: nothing is written to it. Offer to keep the content as a personal note in `brains/personal/` instead, and stop here.
- `mode: "contribute"` with `published: true`: the change becomes a pull request.
- `mode: "contribute"` with `published: false`: the brain has no remote yet; the same steps end in a direct commit, and nothing is pushed.

## 2. Check the note types and relations

Applies to a note written for this brain that came from elsewhere (the personal brain, another brain, or a draft). Compare its frontmatter with the target brain's `Note types` section in `brains/<id>/AGENTS.md`: the whole type (its fields and which are required), never the name alone. Check `schema` in `brains/<id>/brain.yaml` first: a schema-1 brain has no such section and cannot receive a note of a custom type.

- The target has the type and the note fits: go on.
- The target's type requires more (a required `cuisine`, say): ask the user for the missing values and add them.
- The target has no such type. Say so, then offer exactly these three choices, numbered and in this order, and let the user pick. Add no other choice (another brain, a plain note with the fields dropped); nothing is mapped silently.
  1. **Publish the type with the note**, in one pull request: run the `define-type` skill for `<id>` as called from here (it writes the type files and checks them, and does not commit), then write the note and carry on with step 3. The one pull request holds the type files and the note.
  2. **Map the note to `<a type the target has>`**: show what happens to each field first. A field the target doesn't declare is kept or dropped, as the user chooses for each; write nothing until they have chosen for every such field.
  3. **Cancel**: nothing is shared.
- The target is on schema 1: it cannot receive a custom-type note. Say so, and offer to map the note to a type the target has, or suggest that the owners upgrade the brain (`{{cli}} brain upgrade <id> --json`).

Never map a note to another type unless the user chose to. Sharing a note copies it: the source stays where it is. Delete the source only when the user asks for a move, and say that you will before you do it.

For a note that came from another brain, check each relation and `link` value before any `doctor --fix` runs on the copy, also the one in `define-type`: `--fix` can point the value at an unrelated note with the same file name. Follow the value from the note's old folder to see which note it meant. Then, with the user, remove the value or point it at the right note in the shared brain. Never link into `personal`. When the target brain is below schema 3, remove `supersedes`, `depends_on`, `applies_to` and `part_of` from the copy, unless the brain's `Note types` section declares them itself: the brain can't use them. Say so, and offer a *Related* link that says the same.

Then look for relations each new note should carry, when the brain is on schema 3 or higher. Skip this when the `ingest` skill handed the note over: the user has already decided there. Search the brain with 2–4 distinctive words from the note, and open the hits that look related:

`{{cli}} search "<key terms>" --brain <id> --json`

A hit with a non-empty `superseded_by` is history. Find the newest note of its chain (it replaces the hit, directly or through others, and no entry says it is replaced), and relate the note to that one instead:

`{{cli}} related <note-path> --rel supersedes --depth 3 --json`

If the note replaces a hit's decision (`supersedes`), holds only while it holds (`depends_on`), is about it (`applies_to`) or is a piece of it (`part_of`), propose that relation with a one-line reason, and add it only after a yes. When none fits, go on without mentioning it.

## 3. Bring the generated lists up to date

`{{cli}} doctor <id> --fix --json`

It can also change a relation or `link` field whose target is missing, when exactly one note has the same file name. That note may be a different one, so show the user every `link-broken` entry in `data.fixed`, with its old and new value (`changes`), before anything is committed or put in a pull request.

Fix what it still reports (a broken link, a missing `summary`) with the user, and run it again until it reports no errors.

## 4. List the files

`{{cli}} commit <id> --dry-run -m "<title>" --json`

`<title>` is one line that says what changes and why ("Runner cache: decide on layer caching"). The result's `files` are the brain-relative paths in the change, and `branch` is the PR branch it will use.

## 5. Review the people passages

Read `brains/<id>/brain.yaml`. When its `policies.people` is `accountability`, hand the brain id and the `files` to the `people-policy-reviewer` agent.

- `NO FLAGS`: go on.
- For each `FLAG` line: show it to the user and fix the passage together, usually by keeping only the responsibility, decision or outcome.
- Only a flag the user calls a false positive can be overridden, and only with their reason; a real judgement is reworded or removed. Collect the overrides for the body:

  ```
  People-policy overrides:
  - areas/ci/runner-cache-strategy.md:12 — "Maria decided against S3" — a decision, not a judgment
  ```

After a fix, run steps 3 and 4 again.

## 6. Show the proposal

Show the user:

- the title;
- the body: why the change is made, what it covers, and the people-policy overrides if any. The why is what the brain was missing or had wrong, not only where the content came from: "The brain had no record of the arm64 move decided in the CI retro on 2026-11-26, and the cache note lacked the trial's hit rate", not "From the CI retro";
- the files from step 4.

Ask before you open the pull request (or make the direct commit). Change the title or body as the user asks.

## 7. Open it

`{{cli}} commit <id> -m "<title>" --body "<why>" --json`

- PR route: report `data.pr.url` (the PR URL) and the branch. The clone is back on the default branch, without the change: the change is in the PR until it is merged.
- Direct route: report the commit.
- On an error, tell the user what the message says. When it names a compare URL, the branch is pushed and the user can open the pull request there. When it says the changes are back, nothing was lost and the change can be committed again after the fix. When it says they are kept in git stash, tell the user to run `git stash pop` in `brains/<id>/`.
- `E_DOCTOR_ERRORS`: the brain has errors (sometimes from newer notes on `origin`). Run step 3 again, fix what it lists with the user, then step 7.
- `E_SYNC_CONFLICT`: someone changed the same notes on `origin`. The clone is as it was. With the user's agreement, run the git commands the message names in `brains/<id>/` (this is the one time you run git there yourself), resolve the conflicts with the user, then go back to step 3.
