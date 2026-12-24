---
name: ingest
description: Turn an inbox item or the current chat (meeting transcript, article, notes) into proposed knowledge notes in the personal brain or a shared brain you contribute to, show the proposal grouped as decisions, updates, new notes and open questions, and write and commit (or contribute) only what the user approves. Use when the user says "ingest", "process my inbox", "file this", or asks to turn a capture or transcript into notes.
---
# Ingest

Propose first, write only what the user approves. Append by default: replace or delete existing text only when the user explicitly asks. Search before you create: extending an existing note beats a near-duplicate.

## 1. Pick the input

- If the user named an item, use it. If not, list the `.md` files in `brains/personal/inbox/` (oldest first) and ask which one, or use the material in the current chat.
- Read the whole input before proposing anything.

## 2. Route

- List the brains with their mode: `{{cli}} mounts --json`. Read `brains/<id>/brain.yaml` of each that might fit: `description`, `topics` and `out_of_scope`.
- A note goes into `brains/personal/` unless it clearly belongs in a shared brain mounted with mode `contribute` (its `description` and `topics` cover it); then that brain is the target, and the note reaches the team through the `contribute` skill. Name the target brain for each item in the proposal.
- A `read` mount is never a target: nothing is written there. Keep such items as personal notes and say which brain covers the topic.
- Never copy a raw transcript or raw capture anywhere except the personal brain, and never link from a shared brain to the personal brain.

## 3. Find related notes

Search once for each distinct topic of the input (a transcript often covers several; at most four searches), with 2–4 distinctive words from that topic. Every word must occur in a note (at the start of a word), so one search with the words of several topics finds nothing. If a search comes back empty, search once more with fewer words.

`{{cli}} search "<key terms>" --brain personal,<candidate ids> --json`

Then read the `index.md` of each candidate brain, the README of each area the hits sit in, and any maps they belong to. Open the hits that look related.

A hit with a non-empty `superseded_by` is history. Find the newest note of its chain (it replaces the hit, directly or through others, and no entry says it is replaced), and compare with, update or supersede that one instead:

`{{cli}} related <note-path> --rel supersedes --depth 3 --json`

## 4. Propose

Show one proposal, grouped like this. Every item in the four groups comes from the input and carries, on the item itself, a short quote or timestamp from it, so the user can check it quickly. An update repeats the quote or timestamp of the line it comes from: "see decision 1" or the meeting's date is not enough. The same goes for an item that covers the same point as another one, in another group: it repeats the quote too, instead of pointing to the other item.

An edit that follows only from another item, not from the input, is not an item of its own. A pointer to a new note in an area's README, an index line, or a link added to a related note goes under the item that causes it, as part of it.

- **Decisions:** only what was decided, kept apart from things merely discussed.
- **Updates to existing notes:** as a diff of the lines to add (or change, if the user asked).
- **New notes:** only for concepts no mounted brain covers yet, or a decision that replaces a recorded one (see **Relations** below). For each: path, `type`, title, one-sentence `summary`, the links and relations it will carry, and the quote or timestamp it comes from.
- **Open questions and contradictions:** with the existing note they contradict.

What you noticed that the input doesn't say (two existing notes that disagree, a date in the input that has passed) goes after the four groups under **Also noticed**, each with the note or fact it comes from instead of a quote.

**Relations.** In a brain with `schema: 3` or higher in its `brain.yaml`, a `note`, `decision`, `howto` or custom-type note can say how it relates to another note: `supersedes` (it replaces the target), `depends_on` (it holds only while the target holds), `applies_to` (it is about the target) and `part_of` (it is a piece of the target). Propose a relation as part of the note it is stored on, with a one-line reason: "`supersedes: [cache-on-local-disk.md]`: the sync replaced this decision". One added to an existing note goes under **Updates**, as a diff.

- When the input replaces what a `decision` note decided, propose a new `decision` note that `supersedes` it. The old note stays word for word: it is the history. A changed value in a `note` or `howto` is an update of that note instead.
- Propose a relation only when the input or the two notes support it. No relation is the normal case.
- Store it on the note it starts from only, never also on the target. A shared note never relates to a personal one.
- In a brain below schema 3, propose a *Related* link that says the older note is replaced, and mention once that a brain upgrade would let the brain record it.

Whenever a new note is for a brain other than the one the item came from, check it against that brain's types before you propose it, not after. Compare the note's frontmatter with that brain's `Note types` section: the whole type, its fields and which are required, not the name alone. Check `schema` in `brains/<id>/brain.yaml` first: a schema-1 brain has no such section and cannot receive a note of a custom type.

- The target has the type and the note fits: propose it as it is.
- The target's type requires more (a required `cuisine`, say): ask the user for the missing values.
- The target has no such type. Offer exactly these three choices, numbered, cancel included and no other, and let the user pick; nothing is mapped silently: publish the type definition together with the note in one pull request (the `contribute` skill runs the `define-type` skill for it); map the note to a type the target has, showing what happens to each field (a field the target doesn't declare is kept or dropped, as the user chooses); or cancel.
- The target is on schema 1: it cannot receive a custom-type note. Say so, and offer to map the note to a type the target has, or suggest that the owners upgrade the brain.
- Never map a type unless the user chose to. Putting a note into another brain copies it: the source stays, unless the user asked for a move and you said before that the source is deleted.

Then ask what to keep: the user can accept, edit or reject each item, and say whether to keep the inbox item as a source.

## 5. Write what was approved

Placement and format (`brains/<target>/` is `brains/personal/` or the shared target):

- A note goes into an existing area (`brains/<target>/areas/<area>/`) when one fits, else into `notes/`. Create a new area only when the user agrees; it gets a `README.md` with `type: area`.
- Start new notes from the `Note types` section of the brain's `AGENTS.md`: its frontmatter for the type and the template it names. A brain without that section uses `.mesh/templates/notes/<type>.md` and the frontmatter `type`, `summary`, `updated`. An area README also needs `owner` (`@org/team`; in a personal brain `@<login>` or none); a person note may use `name`, `role`, `team`, `responsibilities` and `contact`.
- File names are lowercase kebab-case and unique in the brain. The title states the claim or question ("Layer caching beats artifact caching for our runners"), not just the topic.
- Add a *Related* section with relative markdown links and a reason for each: `[Runner pools](../ci/runner-pools.md): the pools this assumes`. No wikilinks.
- Write a relation as a frontmatter list of paths relative to the note: `supersedes: [../ci/cache-on-local-disk.md]`. Write only the relations the user approved.
- When you edit an existing note, set its `updated` to today.

Then, when every note is personal, in this order:

1. Delete the inbox item as a plain file with `rm <path>` in a POSIX shell (Git Bash on Windows; `Remove-Item` only where no POSIX shell exists), not `git rm`: the commit below stages the deletion. If the user wants to keep it, move it with `mv <path> <target>` to `brains/personal/sources/<slug>.md` instead and give it frontmatter `type: source`, a one-sentence `summary` and `updated`; links from the new notes point to that path. If the shell refuses, ask the user to approve or delete the file before you go on.
2. Check the result and regenerate the brain's generated lists in one call, and fix anything it still reports (a broken link to the removed inbox item, for one):

   `{{cli}} doctor personal --fix --json`

   It can also change a relation or `link` field whose target is missing, when exactly one note has the same file name. That note may be a different one, so show the user every `link-broken` entry in `data.fixed`, with its old and new value (`changes`), before anything is committed or put in a pull request.

3. Commit everything in one call, with a message that says *why* the notes changed (e.g. "Ingest platform sync: runner cache decision, flaky-test question"):

   `{{cli}} commit -m "<why>" --json`

4. Report the files written and whether the result says `"pushed": true`.

When a shared brain is a target, in this order instead:

1. Write the shared notes in `brains/<id>/` (and any personal ones in `brains/personal/`).
2. Run the `contribute` skill's steps for `<id>`. It shows the pull request and opens it only when the user agrees; note the PR URL it reports. If the user stops there, leave the inbox item where it is.
3. Delete or move the inbox item as in step 1 above, then run `{{cli}} doctor personal --fix --json`. Show the user any `link-broken` entry in `data.fixed` with its old and new value, as above.
4. Commit the personal brain, naming the PR in the message, so the removal can be traced:

   `{{cli}} commit -m "Ingest <item>: contributed in <PR URL>" --json`

5. Report the PR URL, the files written and whether the result says `"pushed": true`.
