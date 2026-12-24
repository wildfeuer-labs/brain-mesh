---
name: ask
description: Answer a question from the knowledge in the mounted brains (personal and shared), with links to the notes used, the brains searched, and the owner to ask when nothing answers it. Read-only. Use when the user asks what the team or they themselves know about something, "what did we decide about …", "how do we …", "where is … documented", or wants an answer from their notes.
---
# Ask

Ask never writes: no file is created, changed or committed.

## 1. Route

- List every mounted brain with its mode and description: `{{cli}} mounts --json`. Brains with `cloned: false` have no local copy yet; leave them out and say so.
- For the brains that might hold the answer, read `brains/<id>/brain.yaml`: `description`, `topics` and `out_of_scope`. Pick the candidates; always include `personal` when the question could be about the user's own notes.

## 2. Narrow

Read each candidate's `index.md`, then the area READMEs and maps that match the question. Their generated lists show each note's one-sentence summary, so you can often see the right notes before opening them. A line that ends in `— superseded` is a note that a newer one replaced; step 4 finds the newer one.

## 3. Search

Search the candidates. Every word must occur in a note (at the start of a word), so use 2–4 distinctive words; if nothing comes back, search once more with fewer.

`{{cli}} search "<the question's key words>" --brain <id1,id2> --json`

Hits whose `match` is `summary` are the strongest. Open the top hits and the notes the MOCs pointed you to, and follow their *Related* links when they help.

## 4. Follow

Relations say which note is current and what depends on what. Make at most three `related` calls, apart from following a chain to its end.

- **What is current** (most questions: "what did we decide", "how do we"): a hit whose `superseded_by` isn't empty was replaced. Find the newest note of its chain, which often doesn't contain the question's words:

  `{{cli}} related <note-path> --rel supersedes --depth 3 --json`

  Read each entry as "one note replaces another": with `direction: "in"`, `path` replaces `via`; with `direction: "out"`, `via` replaces `path`. The current note is the one that replaces the hit, directly or through others, and that no entry says is replaced. Open it and answer from it. If it is in `data.more`, run the command again from it first.

  If more than one note is left, show each of them and say that the brain doesn't settle which is current. If none is left, the notes replace each other in a circle: say so and pick none.
- **What is affected** ("what breaks if we change X", "what do we know about X"): run it for the current note about X:

  `{{cli}} related <note-path> --depth 2 --json`

  The answer is the entries with `direction: "in"` and `rel` `depends_on` or `applies_to` whose `via` is that note, or an older note it replaces (those depended on the earlier version; say so). The walk also goes through other links, so an entry with another `via` doesn't count. A replaced note keeps its relations: when a `supersedes` entry says one of them was replaced, name it as history, not as affected. For effects further on, run the command again from an affected note.
- **Anything else:** run `{{cli}} related <note-path> --json` for the hits you will answer from, and open the entries that bear on the question.

An entry with `unmounted: true` is in a brain the user doesn't have; name it as in step 5. If `search` or `related` warns that brains or relations are missing, tell the user the answer may be incomplete and why.

## 5. Answer

- Answer from the notes, and link every note you used with a path relative to the workspace root, e.g. `[Runner cache strategy](brains/brain-team-platform/areas/ci/runner-cache-strategy.md)`.
- Name the brains you searched.
- If a note links to a brain that isn't mounted, or a candidate brain's `links_to` names one, say "this is covered in brain <id>, which you don't have mounted".
- When you answered from the newest note of a chain, name the older notes as history, with links. A replaced note is never the current answer, whatever its `updated` says.
- When two current notes disagree, show both and say which is newer (`updated`).

## 6. No answer

First look for a registered brain that might answer. Run `{{cli}} registry list --json` without words: registries are small, and the word filter keeps only brains that contain every word, so it misses brains that fit. Judge the fit yourself from each brain's `description`, `topics` and `out_of_scope`. Only when the list is long, narrow it with one word: `{{cli}} registry list --json <one key word>`. For each brain that isn't mounted and fits, tell the user, for example "I don't have this, but `<id>` (<description>) might. Mount it to read?". Run `{{cli}} mount <id> --mode read --json` only after a yes, then search it and answer. After that mount, follow the workspace rule for `data.linked`. When the result is `E_NO_REGISTRY`, or nothing fits, go on without mentioning the registry.

Otherwise say plainly that the mounted brains don't answer it. Name who to ask: the `owner` in the frontmatter of the most relevant area's `README.md`, else the `owner` in that brain's `brain.yaml`. When that owner is the user themself (as in their personal brain), don't tell them to ask themselves: say the only brain that could answer is their own, so no one else is on record, and suggest where the answer might live instead (a team or tool the question names).

If the user then wants to keep what they learn elsewhere, suggest the `capture` skill.
