# Proposal: typed relations (schema 3)

Status: **Accepted** · 2026-12-21 · Ramon · Milestone: v2

From the grilling session of 2026-12-21. Decisions that are hard to reverse are [ADR 0005](../adr/0005-typed-relations-are-link-fields.md) and [ADR 0006](../adr/0006-no-frontmatter-extraction-cache.md). Accepted on 2026-12-21 and folded into the [spec](../spec.md) v0.4 (5.10 and the changes in 8); the spec is authoritative from here on, and this document stays as the record of the reasoning. Changes while folding it in: capture stores input verbatim and files nothing, so only ingest and contribute propose relations; superseded notes are reconciled with the delete-outdated-notes rule of 5.5.

## 1. Why

Notes are connected today by *Related* links, which say in prose why two notes belong together. An agent can follow them, but it can't ask which notes they are without opening each one, and it can't tell "replaces" from "depends on". Three kinds of question suffer:

- **Current state:** "what's the current decision on X?" The agent compares `updated` dates and guesses.
- **Impact:** "what changes if X changes?" The agent has no way to find the notes that point at X.
- **Backlinks:** "what refers to this note?" The answer needs a scan of every note.

Typed relations make these edges explicit, checked and queryable, without a second store next to the markdown and without the user writing them by hand.

**Out of scope:** identity across brains ("team A's `runner-pools` is team B's `runner-pools`"), RDF/TTL/JSON-LD export (parked, see 9), and relations inferred without approval.

## 2. Model

**A relation is a link field.** Any frontmatter field whose kind is `link` or `links` is a relation, and the field name is the relation's name. There is no separate relation definition format.

- New field kind **`links`**: a list of relative paths to notes, each checked like any link (spec 6). A single path string is accepted as a one-item list. `links` needs schema 3.
- Direction: a relation is stored on the note it starts from only. The reverse (*superseded by*, *depended on by*) is computed by tools, never written.
- Targets may be in other brains, with the same format and direction rule as body links (spec 6.1, no shared → personal). Relation targets feed `links_to` like body links.

**Core relations.** Schema 3 adds four optional base fields of kind `links` to every knowledge type that can be extended or defined (note, decision, howto, custom types):

| Relation | Meaning | Typical question |
| --- | --- | --- |
| `supersedes` | This note replaces the target; the target is kept as history. | What is current? |
| `depends_on` | This note only holds while the target holds. | What breaks if the target changes? |
| `applies_to` | This note is about the target (a system, process, team note). | What do we know about the target? |
| `part_of` | This note is a piece of a larger whole the target describes. | What makes up the target? |

Structural types (area, map, project, source) and `person` don't get them: structural types already express membership through MOCs, and person notes in shared brains have a fixed key set (5.6). Ownership stays the `owner` field.

**Brain relations.** A brain adds a relation by declaring a `links` (or `link`) field in a type definition or extension in `types/`:

```
# types/decision.yaml — a type extension
fields:
  overrides_policy: { kind: links }
```

The define-type skill offers the core relations first and only proposes a new one when none fits.

```
---
type: decision
summary: Runner caches use the shared S3 bucket, not local disks
updated: 2026-12-21
supersedes: [runner-cache-local-disk.md]
applies_to: [../../../brain-team-platform/areas/ci/runner-pools.md]
---
```

## 3. Writing relations

Relations are added automatically but never silently:

- **ingest, contribute** already search for related notes (spec 7.3, step 3). They now also propose relations, as a group in the same proposal the user accepts, edits or rejects item by item. Each proposed relation names its reason in one line.
- **doctor never infers relations.** It only checks and repairs them (4).
- The **consistency-reviewer** agent flags a relation the two notes don't support, for example a `supersedes` between notes on different topics, or a `depends_on` with no trace in either note.

## 4. Checks (`doctor`)

| Check | Severity | Fix |
| --- | --- | --- |
| A relation target that doesn't exist | error (as for links today) | `--fix` repairs the path when exactly one note in the target brain has the target's file stem |
| A relation target in a brain that isn't mounted | *unmounted*, as for links (6.3) | — |
| A shared → personal relation | error (6.1) | — |
| A note relating to itself | error | — |
| A cycle in `supersedes` or `part_of` | error, listing the cycle | — |
| A note superseded by two or more notes | warning: current state is ambiguous | — |
| A `links` value that isn't a path or list of paths to `.md` files | error (type check) | — |

The stem repair exists because Obsidian rewrites body links when a note moves but not plain paths in frontmatter. File stems are unique within a brain (5.3), so the repair is deterministic; with no or several candidates it stays an error. It also covers existing `link` fields.

## 5. Reading relations

**New command** `related <note-path> [--rel <name>] [--depth <n>] [--brain <ids>] --json`

- Returns, for the note and up to `--depth` hops (default 1, maximum 3): outgoing relations, incoming relations (backlinks), and plain body links with `rel: "link"`.
- `--rel` limits the walk to one relation name, e.g. `--rel supersedes`.
- A walk that reaches a brain that isn't mounted stops there and reports the target as `unmounted`.
- Like `search`, it parses the markdown on every run (ADR 0006). Output is deterministic and sorted.

**search** adds `superseded_by` (a list of paths, empty when current) to each hit. Within the same match tier, superseded notes rank after current ones.

**Generated MOC lists** mark a superseded note: `- [Runner cache on local disk](runner-cache-local-disk.md) — Old caching approach — superseded`.

**ask skill** gets a step **Follow** between Search and Answer:

- For the top hits, run `related`.
- For a question about current state, follow `supersedes` to the newest note of the chain and answer from it, naming the older notes as history.
- For a question about impact, follow incoming `depends_on` and `applies_to`.

## 6. Schema 3 and brain upgrade

Schema 3 changes the built-in types (new base fields, new kind), so it is a new schema version (5.9). The personal brain moves with `upgrade`; a shared brain with `brain upgrade <id>` as a PR.

Collision rule, in addition to 5.9:

- A brain field that has a core relation's name and kind `link` or `links` is compatible: the upgrade drops the brain's field. Existing values stay valid because a single path is a one-item list. No note files change.
- A brain field with a core relation's name and any other kind makes the upgrade refuse, listing each collision.

Brains on schema 1 or 2 keep working; `related` still returns body links and `link` fields for them.

## 7. Performance: no extraction cache

Measured on 2026-12-21 with core 0.5.1 and `node scripts/bench-search.mjs 5000 5` (a generated personal brain of 5,000 notes, ~17 MB, three areas), Windows 11, median of 5 runs:

| Command | Time |
| --- | --- |
| Node startup only (`--version`) | ~310 ms |
| `search "cache runner"` | ~900 ms |
| `doctor` | ~2.2 s |

Reading, parsing and matching all markdown costs about 600 ms per search at 5,000 notes, a brain far larger than a typical personal one. A frontmatter cache would save less than that per call, which is small next to an agent tool call, and would add a file that goes stale until regenerated. So commands keep parsing markdown every run ([ADR 0006](../adr/0006-no-frontmatter-extraction-cache.md)). The script reproduces the measurement; the question reopens when `search` on its default brain exceeds 2 s.

## 8. Spec changes when accepted

- 5.3: base fields gain `supersedes`, `depends_on`, `applies_to`, `part_of` (schema 3).
- 5.4: MOC lists mark superseded notes.
- 5.9: new kind `links`; a `link`/`links` field is a relation; collision rule of 6.
- New 5.10 *Relations*: sections 2–4 of this proposal.
- 7.3: ingest and contribute propose relations.
- 5.5: superseded notes are kept while their history matters; deleting one removes the `supersedes` entry.
- 7.4: lookup step **Follow**.
- 7.5 and the reviewer agent: relation checks.
- Command table: `related`; `search` output gains `superseded_by`.
- `doctor-checks.md`: the checks of 4 (generated from `src/doctor/codes.ts`, so it changes with the implementation).
- Glossary: **Relation**, **Backlink** (added with this proposal).

## 9. Parked

- RDF export (TTL or JSON-LD) of the relation graph: nothing in brain-mesh consumes RDF, and it doesn't help agents. Easy to add later because the graph is derived deterministically.
- Identity across brains (`same_as`).
- A persisted frontmatter index, until the threshold in 7 is crossed.
