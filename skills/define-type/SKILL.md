---
name: define-type
description: Decide with the user whether a new note type is needed in a brain, and write its type definition and body template (spec 5.9). Use when the user wants a new kind of note (recipes, meeting notes, books), asks to add fields to howto, decision, note or person notes, or a note can't be shared because the target brain lacks its type.
---
# Define a type

A type is a promise about frontmatter: which fields a note carries and which are required. Define one only when that promise is worth keeping. Show the user everything before you write it.

## 1. Look at the brain, then ask what is missing

Find out which brain the type is for: `brains/personal/` or a shared brain (`{{cli}} mounts --json` lists them; a `read` mount cannot take a type). Ask only if the user hasn't said.

Then check the brain's schema: read `schema` in `brains/<id>/brain.yaml`. Schema 2 or higher can hold a type; schema 1 cannot. A `links` field or a core relation (step 2) needs schema 3. On schema 1, offer the upgrade now (step 5) before you go further.

Before you ask the user anything else, read the frontmatter of the notes already in `brains/<id>/`. Look for a group of notes the new type would cover: notes that share a value such as `kind: recipe`, or that repeat the same keys no type declares. The base fields `type`, `summary`, `updated`, `maps`, `project`, `sources` and `owner` and the relations `supersedes`, `depends_on`, `applies_to` and `part_of` don't count, and neither do the fields in the brain's `Note types` section, if it has one. When you find a group, tell the user:
- what you found: how many notes, their current `type`, and one example;
- the keys they repeat, and how many of the notes have each one.

Base the draft on those keys and values. Ask only what the notes can't tell you, such as which fields every note must have.

When no such group exists, say before you draft whether you need an example note. If the user already named the fields and which are required, say you will draft from that and need no example. Otherwise ask what kind of notes these are, and for one or two examples.

A note to share whose type the target brain lacks goes through the `contribute` skill first: the user picks there between publishing the type with the note, mapping it, or cancelling. Run this skill for it only after they picked publishing. When the `contribute` skill started you for a note it cannot place (it names the brain and the note), you are on the contribute path: the brain, the note and the need for a type are known, so skip the question about the brain, and see the end of step 4.

## 2. Challenge first

Before you draft anything, check whether something simpler does the job:

- **A map:** a `type: map` note that links the notes together, when the user only wants to find them as a group.
- **An existing type:** `note`, `decision`, `howto` or `person` as they are, or a type the brain already defines (read the `Note types` section of `brains/<id>/AGENTS.md`).
- **A type extension:** extra fields on `note`, `decision`, `howto` or `person`. An extension may only add fields, or set `required: true` on a field that is optional. It has no `description`.

In the reply, name all three, one line each on why it fits or not; skip none, even when the answer seems plain. When one of these fits, say so, show how, and end here without a new type. Add a new type only when none does.

When the user wants a field that points at other notes, offer the core relations first: `supersedes` (replaces the target), `depends_on` (holds only while the target holds), `applies_to` (is about the target), `part_of` (is a piece of the target). From schema 3, `note`, `decision`, `howto` and every custom type have them without declaring them, and declaring one in a custom type is an error. An extension can make one required: `supersedes: { required: true }`, without a `kind`. Propose a new field of kind `links` only when none of the four says what the user means, and name it after the relation (`overrides_policy`).

Existing notes keep their `type`. An extension of their current type covers them as they are. A new type does not: say which notes would have to change their `type`. Change them only if the user approves the list, and in the same change as the type.

## 3. Draft the definition and the template

Open the reply with the line from step 1 about an example: the one you ask for, or that you need none because the user gave the fields. Then show both files and wait for the user's reply. Change them as the user asks.

`types/<name>.yaml`: `<name>` is lowercase kebab-case.

```yaml
description: A recipe we cook from, with its cuisine and how long it takes.
fields:
  cuisine: { kind: string, required: true }
  servings: { kind: number }
  difficulty: { kind: enum, values: [easy, medium, hard] }
```

- `description` is required for a custom type, says in one sentence when to use it, and is quoted when it contains `: `. An extension (a type named `note`, `decision`, `howto` or `person`) has no `description`.
- `kind` is one of `string`, `number`, `boolean`, `date`, `list`, `enum`, `link`, `links`. An `enum` has `values`. `links` (a list of relative paths to notes) needs schema 3. A field is optional unless it says `required: true`.
- Keep the fields few. Require only what every note of the type has.

`types/<name>.md`: the body-only template: the headings and prompts a new note starts from, with no frontmatter.

## 4. Write it

Only when the user approves the draft:

1. The brain must be on schema 2 or higher, and on schema 3 for a `links` field or a core relation (step 1; if it is not, step 5 comes first).
2. Write `types/<name>.yaml` and `types/<name>.md` in `brains/<id>/`.
3. Check and regenerate the lists, and fix what it reports with the user:

   `{{cli}} doctor <id> --fix --json`

   It can also change a relation or `link` field whose target is missing, when exactly one note has the same file name. That note may be a different one, so show the user every `link-broken` entry in `data.fixed`, with its old and new value (`changes`), before anything is committed or put in a pull request.

4. Started from the `contribute` skill: stop after the check above and do not commit. Hand back to `contribute`, which writes the note and opens one pull request with the type files and the note together.

   Otherwise, personal brain: commit and push, with a message that says why the type exists, the need it meets rather than its fields ("Recipe type: keep recipes as notes, findable by cuisine"):

   `{{cli}} commit -m "<why>" --json`

   Shared brain, no note: do not commit. Hand to the `contribute` skill for `<id>` with just the type files and no note: it starts at its step 1 and skips step 2 (no note to check); its steps 3 to 6 check the files and show the proposal, and its step 7 commits them and opens the pull request (an unpublished brain gets a direct commit).

Report the files written. The `Note types` section of `AGENTS.md` now lists the new type with its frontmatter and template.

## 5. When the brain's schema is too old

Say what the brain cannot hold yet (any type on schema 1, a `links` field or a core relation below schema 3), and offer the upgrade first:

- Shared brain: `{{cli}} brain upgrade <id> --json`. It forces every contributor onto a newer core, so the owners decide: ask the user whether to open it. A published brain gets a pull request: the type work continues only after it is merged and the clone is updated with `{{cli}} sync --json` (types in a schema-1 clone are an error), so stop here and say so. If it answers `data.pending: true`, an upgrade pull request is already open: give its link (`data.pr.url`) and stop the same way. An unpublished brain gets a direct commit: continue at once.
- Personal brain: `{{cli}} upgrade --json`. The personal brain moves with the workspace.

Go on to step 4 once the brain is upgraded.
