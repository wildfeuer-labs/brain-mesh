# brain-mesh — Specification

Draft v0.3 · 2026-11-30 · Ramon

v0.2 folds in the grilling session of 2026-11-22; v0.3 adds note types defined in brains (5.9) from the grilling session of 2026-11-30. Terms are defined in [GLOSSARY.md](../GLOSSARY.md); decisions that are hard to reverse are recorded in [adr/](adr/). The build order is in [plan/v0-breakdown.md](plan/v0-breakdown.md).

## 1. Purpose

brain-mesh gives every employee an AI workspace with a personal second brain, and lets them mount the company's shared brains so knowledge can be written and found by agents across team boundaries.

Why not a wiki: brains are plain markdown in git. Agents read and write that natively, every change is reviewable as a PR, and routing metadata lets an agent find the right brain before it searches.

**Goals**

- One command to create a workspace with a personal brain, ready for Claude and GitHub Copilot.
- Mount any shared brain by git URL or by its id in the registry, read-only or contributing.
- Agents capture, file and retrieve knowledge; humans approve every change.
- Works in Obsidian first, VS Code second.
- Deterministic checks (`doctor`) keep brains consistent.
- Users get new core features (skills, tools, templates) by upgrading, without losing their own changes.

**Non-goals (for now)**

- Unattended agent edits.
- Auto-merge rules for brain PRs.
- Embeddings / vector search (designed for, not built).
- Real-time collaboration; git is the sync layer.
- Hosting or a server component.
- Per-company presets: there is one core template for every organisation.

## 2. Concepts

A workspace holds tooling and the personal brain; a shared brain holds knowledge and its own rules. Everything else follows from that split. Full definitions live in [GLOSSARY.md](../GLOSSARY.md).

| Term | Meaning |
| --- | --- |
| Workspace | A user's own git repo with tooling, configuration and the personal brain; shared brains are mounted inside it. One per user. |
| Brain | Markdown notes plus a manifest (`brain.yaml`) and an `AGENTS.md`. Holds knowledge and the rules for that knowledge. |
| Personal brain | Exactly one per workspace, at `brains/personal/`, part of the workspace repo. One writer. |
| Shared brain | Its own git repo, many writers, changes only via PR. Never contains a workspace. |
| Unpublished brain | A shared brain without a remote yet; follows shared rules, committed to directly until published. |
| Mount | A shared brain cloned into `brains/<brain-id>/`, recorded in `mesh.yaml`. A real clone, never a submodule. |
| Mount mode | `read` or `contribute`. `contribute` requires push rights. Agents never propose edits to `read` mounts. |
| Manifest | `brain.yaml`: id, type, scope, owner, policies. Read for routing and copied into the registry. |
| Registry | A repo listing discoverable shared brains, one file per brain (v1). |
| Core | The brain-mesh package: CLI, templates, shared skills, agents and tools, one version. |
| Area | A folder for an ongoing responsibility or sub-team topic, holding its knowledge notes plus a README as its MOC. |
| MOC | A map of content: curated part plus generated list. Kinds: root index, area README, notes README, map, project note. |
| Map | A MOC for a cross-cutting topic; notes join it through their `maps` frontmatter. |
| Knowledge note | A note of type note, decision, howto, person or a custom type; lives in one area or in `notes/`. |
| Note type | What a note declares in `type`. Built-in types come from the core per schema version; custom types and type extensions are defined in the brain's `types/` (5.9). |
| Schema version | `schema` in `brain.yaml`; fixes the built-in types and everything generated inside the brain. Changes only through a brain upgrade. |
| Owner | The team (or, for the personal brain, the user) accountable for a brain or area. Not the author. |
| Contributor | Has push rights on a shared brain's repo. |
| Maintainer | Has the maintain or admin role on a brain's repo; needed to register it. |

## 3. Components

| Component | Owned by | Form | Responsibility |
| --- | --- | --- | --- |
| brain-mesh core | the product | one repo, npm package (Apache 2.0) | CLI with all deterministic logic, workspace and brain templates, shared skills, agents and tools; released together. |
| Workspace | each user | git repo in the user's own namespace, rendered by `init` | Personal brain, instructions for Claude and Copilot, skills, own tools, `mesh.yaml`, Obsidian settings. |
| Shared brain | a team | git repo, rendered by `brain new` | Folder structure, `brain.yaml`, `AGENTS.md`, root `index.md`, its own type definitions and their templates (5.9). Built-in note templates come from the core, not the brain. |

**One core, upgraded by everyone.** There is a single template that keeps evolving. New skills, tools and template features ship as new core versions and reach users through `upgrade`. A per-company preset layer is parked (10).

**Versioning.** Semver on the core. Each workspace pins its core version in `mesh.yaml`; generated instructions and skills invoke the CLI as `npx -y brain-mesh-ai-workspace@<pinned>`, so agents never depend on a global install and never upgrade by accident. People may install the CLI globally to type `brain-mesh`; commands that change a workspace refuse any version but the pinned one (`E_PIN_MISMATCH`). `brain-mesh upgrade` bumps the pin and re-renders managed files (4). `brain.yaml` records the brain `schema`; `doctor` warns when a mounted brain needs a newer core. Everything brain-mesh generates inside a brain depends only on the brain's `schema`, never on the core version (ADR [0001](adr/0001-generated-moc-lists-travel-in-each-pr.md)).

**Requirements.** Node 22 LTS or newer, git, and an installed and logged-in GitHub CLI (`gh`). The CLI checks `gh auth status` first, then uses `gh` for API calls; the default `gh auth login` scopes (`repo`, `read:org`) are enough. Git transport uses the user's existing git setup. The enterprise must allow managed users to own repos in their namespace (no "Block the creation of user namespace repositories"); if it doesn't, `init` says so and asks for `--remote <url>`. Libraries: `commander`, `zod`, `yaml`, `mdast-util-from-markdown`, `execa` (see [chunk 1 research](research/2026-11-chunk-01-research.md)).

## 4. Workspace

The workspace and the personal brain are one git repo in the user's own namespace of their company-managed account (ADR [0002](adr/0002-workspace-and-personal-brain-share-one-repo.md)). Agents run at the workspace root; the Obsidian vault is `brains/`, so tooling stays out of the vault while every cross-brain link resolves inside it.

```
workspace/                    # git repo (user's namespace), agents run here
├── mesh.yaml                 # pin, mounts (user-owned)
├── AGENTS.md                 # generated: workspace conventions + mount table
├── CLAUDE.md                 # generated: one line importing AGENTS.md
├── .mesh/                    # managed, gitignored, re-rendered on init/upgrade
│   ├── skills/               # shared skills, Agent Skills format (SKILL.md)
│   ├── agents/               # shared agents, one source format
│   ├── tools/                # tools shipped by the core
│   └── hooks/                # git hooks (pre-commit warning, 7.2)
├── .local/                   # user-owned: own skills, agents and instructions
├── tools/                    # user-owned: own tools with tests, node_modules allowed
├── .claude/  .github/        # generated client subfolders gitignored; user files kept
└── brains/                   # the Obsidian vault
    ├── .obsidian/            # vault settings, tracked
    ├── personal/             # personal brain, tracked in the workspace repo
    ├── brain-team-platform/  # shared, contribute — own clone, gitignored
    └── brain-handbook/       # shared, read — own clone, gitignored
```

**`mesh.yaml` (sketch)**

```
# yaml-language-server: $schema=<published mesh.yaml schema>
version: 1
brain_mesh: 0.4.2                 # pinned core version
user: ramon                       # GitHub login, used in branch names
mounts:
  - id: brain-team-platform
    url: git@github.com:acme/brain-team-platform.git
    mode: contribute
  - id: brain-handbook
    url: git@github.com:acme/brain-handbook.git
    mode: read
  - id: brain-ideas               # unpublished: no url yet
    mode: contribute
registry: https://github.com/acme/brain-registry.git   # optional: where `mount <id>` looks brains up
```

**Creating and restoring.** `init` in an empty folder first creates an empty private repo in the user's namespace (`gh repo create --private`, default name `ai-workspace`, or `--name <repo>`), or checks that `--remote <url>` is an existing empty repo. Then it creates the workspace, the personal brain and the `tools/` scaffold, writes `.gitattributes` before its first commit, enables the git hook and pushes. Anything that can fail is checked before the first file is written. `init` inside a cloned workspace that already has a `mesh.yaml` restores it: it re-renders managed files from the pinned version, enables the git hook, and runs `sync`, which clones every missing mount.

**Managed vs user files.** `.mesh/`, the generated client subfolders and every file marked `generated by brain-mesh` are managed files: re-rendered by `upgrade` and gitignored where regenerable. User changes go in `.local/` and `tools/`, which upgrades never touch; `.local/` instructions are concatenated into the generated `AGENTS.md`, because Copilot has no include syntax. Files outside the generated subfolders of `.claude/` and `.github/` (such as `.claude/settings.local.json`) belong to the user. Template files a user may edit by hand (Obsidian settings) are never overwritten; `upgrade` shows them as a diff to accept or skip.

**Config files have JSON Schemas.** `mesh.yaml` and `brain.yaml` carry a schema header, so VS Code gives completion and validation when editing by hand.

### 4.1 Customisation layers

Nothing the core ships is edited in place; it is extended or overridden by the user: **core → user**.

| What | Core ships | User can |
| --- | --- | --- |
| Defaults for new shared brains | `people: accountability` policy, folder structure | — |
| Note types | built-in types and their body templates, fixed per schema version | add custom types and type extensions in a brain's `types/` (5.9); they apply to everyone writing to that brain |
| Instructions (`AGENTS.md`) | base conventions | append personal sections in `.local/` |
| Skills and agents | shared skills and agents | add own; override a core one by using the same name |
| Tools | core tools in `.mesh/tools/` | add own in `tools/`, with or without a skill |
| Obsidian settings | link format, ignored folders | anything except the link settings (`doctor` checks those) |

- An override replaces the whole skill. When the overridden skill changes upstream, `upgrade` warns and shows the diff.
- A brain's `policies` live in the brain and are enforced for everyone who writes to it; no workspace can loosen them.
- Whether a user tool comes with a skill is the user's choice.

### 4.2 Executable code

Code is allowed in the core and in the workspace (`.mesh/tools/`, `tools/`, `.local/`); it is never allowed in brains (ADR [0003](adr/0003-code-in-workspaces-never-in-brains.md)). `init` scaffolds `tools/` with one `package.json` for TypeScript and Vitest; each tool is a subfolder with its own tests, run with the normal `npm test`. Other languages are allowed but not scaffolded. More tooling (e.g. an app launcher) is parked (10).

## 5. Brain

A brain has a fixed, shallow structure; personal and shared brains differ only in two folders and in their policies.

### 5.1 Structure

```
brain/
├── brain.yaml     # manifest: id, type, description, topics, owner, policies
├── AGENTS.md      # conventions for agents and humans (generated + brain-specific part)
├── CLAUDE.md      # generated: one line importing AGENTS.md
├── CODEOWNERS     # shared only, generated from area owners
├── index.md       # root MOC: every area, map and project
├── inbox/         # personal only: unprocessed captures, no rules
├── daily/         # personal only: the user's own journal
├── areas/         # one folder per area / sub-team, one level deep
│   ├── frontend/
│   │   ├── README.md                 # area MOC (type: area)
│   │   └── component-library.md
│   └── ci/
│       ├── README.md
│       └── runner-cache-strategy.md
├── notes/         # knowledge notes that belong to no area, flat
│   └── README.md  # MOC for notes/
├── maps/          # type: map, one note per cross-cutting topic
├── projects/      # type: project, one hub note per finite piece of work
├── sources/       # type: source — books, talks, articles, kept captures
└── types/         # schema 2+: type definitions and their templates (5.9), not notes
    ├── README.md
    ├── recipe.yaml
    └── recipe.md
```

| Folder | Holds types | Owned by |
| --- | --- | --- |
| `areas/<area>/` | knowledge types (note, decision, howto, person, custom types); `README.md` is `area` | the area's `owner`, else the brain's |
| `notes/` | knowledge types | brain owner |
| `maps/`, `projects/`, `sources/` | map, project, source respectively | brain owner |
| `types/` | no notes: type definitions and body templates | brain owner |

`doctor` checks that each note's type matches its folder. A note that matters to several areas stays in the area that owns it and joins a map (5.4). No `archive/`: outdated notes are deleted (5.5).

### 5.2 Manifest (`brain.yaml`)

```
# yaml-language-server: $schema=<published brain.yaml schema>
id: brain-team-platform      # shared: = repo name = mount folder name; personal: always "personal"
name: Platform Team
type: shared                 # shared | personal
description: >-
  CI/CD, build infrastructure, developer tooling, runners.
topics: [ci, build, runners, developer-tooling]
out_of_scope: Application monitoring and on-call; see brain-sre.   # optional
schema: 1
requires: ">=0.3"            # minimum brain-mesh version
owner: "@acme/platform"      # fallback owner for notes/, maps/, projects/, sources/ and areas without one
policies:
  people: accountability     # personal brains: none
links_to: [brain-handbook]   # generated by doctor from outgoing links
```

`description` is the main routing signal, so it is required and kept short. `topics` and `out_of_scope` sharpen routing; a registry entry is copied from these fields, never written separately. The personal brain has `id: personal`, `type: personal`, `owner: "@<login>"`.

### 5.3 Note conventions

- File names: lowercase kebab-case only (Windows and macOS ignore case, Linux doesn't). Every file stem is unique within the brain, except `README.md` and `index.md`. A map's name is its file stem in `maps/`, a project's name its stem in `projects/`.
- The title states the claim or question, not just the topic: "Layer caching beats artifact caching for our runners".
- One concept per note. Search before creating; extend an existing note rather than adding a near-duplicate.
- Required frontmatter: `type`, `summary` (one sentence), `updated` (set by the agent on every write; `doctor` checks the format only). Built-in types: note, decision, howto, source, person, area, map, project; a brain can add custom types and extend built-in knowledge types (5.9).
- Optional frontmatter: `maps` (list of map names), `project`, `sources`. There is no `area` field: the folder is the area.
- `summary` is written for routing: specific and self-contained. It appears next to each note in generated MOC lists, so a lookup can scan MOCs before opening notes.
- A *Related* section lists links with the reason for each: `[Runner pools](../ci/runner-pools.md): the pools this assumes`.
- Link, don't copy: context about another brain's note is your own note that links to it.
- Plain markdown and YAML frontmatter only; no plugin-specific syntax (see 9).

### 5.4 MOCs

Every area README, map and project note is a MOC with two parts: a curated part written by humans or agents (context, key notes, reading order) and a generated list that `doctor --fix` keeps complete. A map is created only once a topic has about 10 notes; until then the area READMEs are enough.

| MOC | File | Generated list contains |
| --- | --- | --- |
| Root | `index.md` | every area, map and project, plus `notes/` |
| Area | `areas/<area>/README.md` | every note in the folder |
| General | `notes/README.md` | every note in `notes/` |
| Map | `maps/<topic>.md` | every note with `<topic>` in its `maps` field |
| Project | `projects/<project>.md` | every note with `project: <project>` |

A note joins a cross-cutting topic through its frontmatter:

```
---
type: note
summary: How we cache node_modules on CI runners
maps: [ci-performance]
updated: 2026-11-21
---
```

The generated part of a MOC sits between markers:

```
<!-- brain-mesh:index -->
- [Runner cache strategy](../areas/ci/runner-cache-strategy.md) — How we cache node_modules on CI runners
<!-- /brain-mesh:index -->
```

Generated lists are plain relative links, so they work in Obsidian, VS Code, on GitHub and for agents. Obsidian Bases or Dataview can add personal views but never replace these lists.

**Generated content in shared brains** (MOC lists, `CODEOWNERS`, `links_to`) is regenerated on the contributor's machine and committed inside the same PR. Output is deterministic, sorted and depends only on `schema`. When two PRs conflict inside a generated block, `doctor --fix` resolves it by regenerating instead of merging text (ADR [0001](adr/0001-generated-moc-lists-travel-in-each-pr.md)).

### 5.5 Note lifecycle

- Notes are edited in place; git history is the archive.
- Outdated notes are deleted, not moved. Before deleting, the agent finds inbound links in the same brain and fixes them in the same change; generated MOC lists update on the next `doctor --fix`.
- Inbound links from other brains cannot be fixed by the deleting brain; `doctor` in each workspace reports them as broken.
- A finished project: durable knowledge moves into the owning areas, then the project note is deleted.
- Renaming an area moves its folder. `doctor --fix` rewrites links inside the brain; links from other brains are reported as broken, so renames should be rare.

### 5.6 People notes

|  | Personal brain | Shared brain |
| --- | --- | --- |
| Allowed | Whatever the owner chooses to keep | Names only to record responsibilities (who owns what), decisions (who decided what) and outcomes (what happened) |
| Not allowed | — | Any judgement of people: opinions, assessments, performance, behaviour, private life |
| Enforcement | none | `policies.people: accountability` in `brain.yaml`, the people-policy check, PR review |

**Person notes in shared brains** may only use the frontmatter keys `type`, `summary`, `updated`, `name`, `role`, `team`, `responsibilities`, `contact`. A body is allowed and is checked by the reviewer agent. A shared brain cannot extend `person` (5.9); the personal brain can.

**People-policy check.** Runs in the `contribute` skill on the changed files before a PR is opened; the deterministic half also runs in the brain's CI (`doctor --ci`, 9.4):

- **Deterministic (`doctor`):** person-note frontmatter keys outside the allowed set.
- **Agent (people-policy reviewer):** reads every passage that mentions a person and flags anything that is not a responsibility, decision or outcome.

Flags must be fixed before the PR is opened. A false positive can be overridden only with a reason written into the PR description, which the reviewer sees.

### 5.7 Ownership

- Every area README carries `owner: "@org/team"` in its frontmatter; areas without one, and the other top-level folders, fall back to the brain's `owner`.
- Owner means accountability, not authorship: any contributor may propose changes via PR; the owner reviews, answers "is this still true?" and is the contact when a lookup finds no answer.
- Owners are teams by default, so people can leave without orphaning an area.
- `doctor --fix` generates a root-level `CODEOWNERS` from area owners. The root location is read by both GitHub and GitLab (9.4). GitHub prefers `.github/CODEOWNERS` over the root file, so a brain must not have one there.
- A valid owner is a team that exists **and** has write access to the brain repo; GitHub silently ignores owners without it.

### 5.8 Sources and transcripts

Raw meeting transcripts and other raw captures stay in the personal brain. Only reviewed knowledge extracted from them goes into shared brains. Because shared → personal links aren't allowed, the shared note names its source in words.

### 5.9 Note types

Every note declares its note type in `type`. Built-in types come from the core and are fixed per schema version; a brain adds custom types and extends built-in knowledge types in its `types/` folder (ADR [0004](adr/0004-note-types-defined-in-the-brain.md)). The types that apply to a brain are the built-ins of its schema version plus its own type definitions, so a brain describes the shape of its own notes and keeps it wherever it is cloned or mounted.

| Types | Defined by | A brain can |
| --- | --- | --- |
| Structural: area, map, project, source | core | nothing; each is tied to its folder (5.1) and to the MOCs (5.4) |
| Built-in knowledge: note, decision, howto | core | extend them |
| person | core | extend it in the personal brain only; in shared brains its keys are fixed (5.6) |
| Custom | the brain | define them |

**Type definitions.** One YAML file per definition in `types/`, named after the type. A file named after a built-in knowledge type is a type extension; any other file is a custom type.

```
# types/recipe.yaml — a custom type
description: "A cooking recipe: what you need and how to make it."
fields:
  servings:    { kind: number, required: true }
  ingredients: { kind: list,   required: true }
  cuisine:     { kind: enum, values: [italian, japanese, german, other] }
  source_url:  { kind: string }
```

```
# types/howto.yaml — a type extension
fields:
  estimated_time: { kind: string }
  owner:          { required: true }    # base field made required
```

- `description` is required for a custom type and not allowed in an extension. It says in one sentence when to use the type; agents and the define-type skill choose types by it.
- `fields` maps a field name to `kind`, `required` (default `false`) and, for `kind: enum` only, `values`.
- Kinds: `string`, `number`, `boolean`, `date` (`YYYY-MM-DD`), `list` (of strings), `enum` (one of `values`), `link` (a relative path to a note, checked like any link, 6).
- Type names are lowercase kebab-case, unique in the brain, and never the name of a built-in type.
- Every custom type has the base fields of 5.3: required `type`, `summary`, `updated`; optional `maps`, `project`, `sources`, `owner`. A custom type cannot declare or redefine them.
- An extension may add fields and may set `required: true` on a field the built-in type (or the base) keeps optional, naming it without `kind`. It cannot remove a field, change a field's kind, or make a required field optional.
- Custom-type notes are knowledge notes: they live in an area or in `notes/`, never in their own folder.
- Frontmatter keys that no definition declares stay allowed, as for built-in types; person notes in shared brains keep their fixed key set (5.6).
- Type definitions say nothing about the note body; the template shapes it and the reviewer agent checks it.

**Templates.** Templates hold the body only. The frontmatter an agent starts from is generated from the type's full set of fields (base, built-in, extension), so a template never drifts from its type. Built-in body templates are core templates in `.mesh/templates/notes/<type>.md`; a custom type's body template is `types/<name>.md`, and a custom type without one starts with an empty body. A brain can replace the body template of a built-in knowledge type (note, decision, howto, person) with its own `types/<type>.md`, with or without an extension for that type, so a team gets one shape for its howtos; structural types keep the core's templates. The types block in `AGENTS.md` names whichever template applies.

**Agents learn the types from `AGENTS.md`.** Each brain's generated `AGENTS.md` gets a `brain-mesh:types` block listing every type that applies in that brain, built-in and custom: name, description, a frontmatter skeleton with required and optional fields and their kinds, and the template path. Skills read this block instead of a fixed template path. Like all generated content it depends only on the schema version and the brain's own files (ADR 0001), and `doctor --fix` regenerates it.

**Ownership.** The generated `CODEOWNERS` maps `/types/` to the brain owner: a type is a convention for the whole brain, not for one area.

**Schema versions.** Type definitions need `schema: 2`; schema 2's built-in types are the same as schema 1's. A brain on schema 1 is valid without `types/` and keeps working unchanged. Built-in types are frozen per schema version: any change to one, even a new optional field, ships as a new schema version, so two cores with the same schema version never generate different content.

**Brain upgrade.** Moves a brain to a newer schema version:

1. Check the brain's type extensions against the new built-ins; refuse, listing each collision, if a field the brain adds now also exists in the core with a different kind. A collision with the same kind is resolved by dropping the brain's field.
2. Set `schema` in `brain.yaml`.
3. On reaching schema 2, write `types/README.md` as a seed file: what type definitions are, and a pointer to the define-type skill.
4. Regenerate the types block in `AGENTS.md` and `CODEOWNERS`.

No files are written for built-in types; they are implied by the schema version. The personal brain is upgraded by `upgrade` together with the workspace, because it has a single writer. A shared brain is only upgraded by `brain upgrade <id>`, which opens a PR (unpublished: a direct commit), because the new schema forces every contributor onto a newer core; this is the owners' decision, never a side effect of one user's `upgrade`. `doctor` reports a shared brain that could be upgraded as info.

**Writing a note into a brain.** Whenever a note is written to a brain (ingest, contribute, later `promote`), it is checked against the target brain's full type, never by name alone:

- The target has the type and the note fits: write it.
- The target's type requires more (e.g. a required `cuisine`): the skill asks for the missing values.
- The target has no such type. The user picks one of: publish the type definition together with the note in one PR; map the note to a type the target has, with the skill showing what happens to each field (fields the target doesn't declare can be kept or dropped); or cancel. Nothing is mapped silently.
- The target is on schema 1: it cannot receive a custom-type note. The skill says so and offers mapping, or suggests the owners upgrade the brain.

Sharing a note copies it by default; a move deletes the source, and the skill says so before doing it.

**define-type skill.** Helps a user decide whether they need a type, and writes one:

1. Asks what the notes are, with one or two examples.
2. Challenges first: would a map, an existing type or a type extension do? It ends without a new type when that is the better answer.
3. Drafts `types/<name>.yaml` and the body template and shows both.
4. Writes them into the chosen brain; for a shared brain through the contribute flow as a PR.
5. If the brain is on schema 1, offers its brain upgrade first.

**Not in v1:** renaming or migrating a type (an agent rewrites `type:` across notes; deleting a definition still in use makes `doctor` fail on those notes), JSON Schemas for custom types, checks on the note body.

## 6. Linking

Links are standard markdown links with relative paths; the only forbidden direction is shared → personal. No Obsidian plugin is needed in v0.

### 6.1 Allowed directions

| From \ To | Personal | Shared |
| --- | --- | --- |
| Personal | yes | yes |
| Shared | **no** | yes |

`doctor` fails on a shared → personal link, and agents never propose one.

### 6.2 Format

- Inside a brain (from `areas/frontend/`): `[Runner cache](../ci/runner-cache-strategy.md)`
- Across brains: `[Release process](../../../brain-handbook/areas/engineering/release-process.md)` — resolves because every brain sits at `brains/<brain-id>/` for every user.
- No wikilinks. Obsidian resolves `[[name]]` by file name across the whole vault, so with several brains mounted the same link can hit different files for different users.
- Obsidian settings shipped in the template: *Use [[Wikilinks]]* off, *New link format* = relative path, *Automatically update internal links* on — in `brains/.obsidian/app.json`: `"useMarkdownLinks": true, "newLinkFormat": "relative", "alwaysUpdateLinks": true`.

### 6.3 Links to brains the reader hasn't mounted

- `doctor` writes outgoing brain ids to `links_to` in `brain.yaml` (v0).
- After `mount`, brain-mesh lists the `links_to` brains that aren't mounted, looked up in the registry (`data.linked`), and the command to mount each read-only; the workspace instructions offer them. One level only; an id the registry doesn't list is named, not guessed (v1).
- If the target isn't mounted, `doctor` reports the link as *unmounted*, not *broken*, and agents say "this is covered in brain X, which you don't have mounted".
- Shared brain ids are repo names, which the git host keeps unique within an org. `mount` refuses an id that collides with an existing mount or with `personal`.

**Known limitation:** cross-brain relative links don't resolve on github.com. Acceptable for v0.

## 7. Agent behaviour

Agents write most of the content, but never unattended: they propose, the user approves, and published shared brains only change through PRs.

### 7.1 Editing rules

- **Propose first.** Every change is shown as a proposal (target brain, files, what is added) before anything is written.
- **Append by default.** Existing content is only replaced or deleted when the user explicitly asks.
- **Search before create.** Prefer extending an existing note; new notes need a reason.
- **Respect mount mode.** Agents read mount modes from `brain-mesh mounts --json` and never propose edits to `read` mounts. If the user wants to change one, the agent offers to note it in the personal brain instead.
- **Respect direction.** No shared → personal links; no personal content copied into shared brains without the user saying so.
- **Respect policies.** Agents apply the brain's `policies` (5.6).
- **Keep raw material personal.** Transcripts and raw captures are never proposed for shared brains (5.8).
- **Keep information and infrastructure apart.** Agents stage only the paths of the brain they write to and point out a commit that would mix brain content with tooling.

### 7.2 Writing to brains

| Brain | After approval |
| --- | --- |
| Personal | Commit only paths under `brains/personal/`, `pull --rebase`, push (`brain-mesh commit`). |
| Shared, published (`contribute`) | Branch `mesh/<user>/<slug>` from fresh `origin/<default>`, commit, push, open a PR, return the clone to the default branch. |
| Shared, unpublished | Commit directly to the default branch. |
| Shared (`read`) | Nothing is written. |

The local clone of a shared brain always shows merged state; content of open PRs is not visible locally. There is no separate operations log: the *why* of a change goes into the commit message and PR description.

**Mixed-commit warning.** `init` enables a pre-commit hook from `.mesh/hooks/` that warns, but never blocks, when a workspace commit touches both `brains/personal/` and anything outside it. The workspace is the user's own space; the warning is a help, not enforcement.

### 7.3 Ingestion workflow

1. Take an item from the personal `inbox/` (or from the current chat).
2. Decide which brain and area it belongs to, using `brain.yaml` descriptions, topics and maps.
3. Find related notes, maps and areas.
4. Propose: notes to create or append to, maps to join, changes to curated MOC text if needed, links.
5. On approval, write and commit, or open a PR. Then the inbox item is removed (for a PR: when it is opened; the removing commit names the PR URL), or, if the user wants to keep it as a reference, moved to `sources/`.

A proposal from an input (meeting, article, chat) groups its items so the user can accept, edit or reject each:

- **Decisions**, kept apart from things only discussed.
- **Updates to existing notes**, as diffs.
- **New notes**, only for concepts not yet in any mounted brain.
- **Open questions and contradictions** with existing notes.
- Each item carries a short quote or timestamp from the input, so it can be checked quickly.

### 7.4 Lookup workflow

1. **Route** (agent judgement): read `description`, `topics` and `out_of_scope` from each mounted `brain.yaml` and pick candidate brains.
2. **Narrow:** read each candidate's `index.md` and the relevant area READMEs or maps.
3. **Search:** `brain-mesh search <query> --brain <ids> --json` matches `summary` fields first, then full text, within the candidates.
4. **Answer** with links to the notes used, name the brains searched, and mention linked brains that aren't mounted.
5. **No answer:** name the owner of the most relevant area as the person to ask.

Embeddings later replace only the inside of `brain-mesh search`, so skills don't change when they arrive.

### 7.5 Skills and agents in v0

| Name | Kind | Purpose |
| --- | --- | --- |
| capture | skill | Drop raw input into `inbox/` with minimal structure. |
| ingest | skill | Workflow 7.3. |
| ask | skill | Workflow 7.4. |
| contribute | skill | Run `doctor` and the people-policy check, then branch, commit and open a PR. |
| consistency-reviewer | agent | Finds contradictions and duplicates in a brain's content; reports, doesn't edit. |
| people-policy-reviewer | agent | Flags passages about people that aren't responsibilities, decisions or outcomes (5.6). |
| define-type | skill (v1) | Decide whether a new note type is needed and write its definition and template (5.9). |

Skills and agents are written once in `.mesh/` (and `.local/`) and rendered into each client's format (9.2).

## 8. brain-mesh CLI

The CLI holds all deterministic logic so Claude and Copilot call the same commands; skills stay thin wrappers. Every command supports `--json` for agents.

| Command | Does | Phase |
| --- | --- | --- |
| `init [--remote <url> \| --name <repo>]` | New: create workspace, personal brain and private workspace repo. Existing `mesh.yaml`: restore (re-render, enable hook, `sync`). | v0 |
| `commit [brain] --message <text>` | Commit a brain's changes by the route of 7.2 (personal: commit, rebase, push; shared: PR, or a direct commit while unpublished; `read`: refused). Other changes in the workspace stay as they are. | v0 |
| `mount <git-url> [--mode read\|contribute]` | Clone into `brains/<id>/`, record in `mesh.yaml`, regenerate instructions. `contribute` is refused without push rights. | v0 |
| `unmount <id>` | Remove the clone and the `mesh.yaml` entry. | v0 |
| `mounts` | List mounts with mode, path, description and published state. | v0 |
| `sync` | Clone missing mounts; fast-forward existing ones; skip and report dirty or diverged mounts. Pull and push the workspace repo. | v0 |
| `doctor [brain] [--fix] [--offline]` | Checks below; `--fix` for safe repairs and regeneration. | v0 |
| `search <query> [--brain <ids>]` | Deterministic summary-then-full-text search across mounts. | v0 |
| `brain new <git-url>` | Default: render the shared template into an existing empty repo, push the first commit, mount as `contribute`. | v0 |
| `brain new <id>` | Without URL: create an unpublished shared brain locally. | v0 |
| `brain publish <id> <git-url>` | Add the remote, push, record the URL, switch to PR-only. Refuses if repo name ≠ id. | v0 |
| `upgrade [--to <version>]` | Bump the pin, re-render managed files; user files untouched, hand-edited template files and overridden skills shown as a diff. From v1 also upgrades the personal brain to the newest schema the core supports (5.9). | v0 |
| `mount <id-or-url>` | An argument that is a brain id is looked up in the registry; the entry's URL then takes the `mount <git-url>` path. A local brain in the current folder is written `./brain-x`. Reports unmounted `links_to` brains (6.3). | v1 |
| `brain upgrade <id> [--to <schema>]` | Upgrade a shared brain to a newer schema version (5.9): check type extensions for collisions, bump `schema`, seed `types/`, regenerate; opens a PR (unpublished: direct commit). | v1 |
| `register <id> [--update]` | Checks that the caller maintains the brain repo and opens a PR that adds (or with `--update` changes) the brain's entry in the registry. | v1 |
| `registry new <git-url>` | Set up an empty repo as a registry with its check and merge workflow; with admin rights, also its repo settings and ruleset. | v1 |
| `registry use <url>` | Record the registry in `mesh.yaml`, commit and push. `init --registry <url>` does it for a new workspace. | v1 |
| `registry list [words…]` | Show registered brains, filtered by words. | v1 |
| `registry check [--base <ref>]` | Validate a registry repo and say whether a change is a plain addition; run by the registry's CI. | v1 |

Supplying a remote URL to `brain new` is the documented default; the local-only form is for trying an idea before a repo exists.

**`doctor` checks (v0)**

- Broken links; unmounted cross-brain targets reported separately.
- Shared → personal links (error).
- Missing or invalid frontmatter (`type`, `summary`, `updated`); `maps` or `project` values that point to a MOC that doesn't exist.
- Note type doesn't match its folder; knowledge notes outside `notes/` or an area; area folders nested deeper than one level; areas without a README.
- File names that aren't lowercase kebab-case; duplicate file stems inside a brain (except `README.md`, `index.md`); shared brain id that differs from the repo name; id collisions across mounts or with `personal`.
- Shared brains: person-note frontmatter keys outside the allowed set (5.6).
- Note types (v1, 5.9): a note's `type` that is neither a built-in type nor defined in `types/`; a required field missing, or a field value of the wrong kind or outside its `enum` values; a type definition that doesn't parse or breaks the rules of 5.9 (bad name, name of a built-in type, missing `description`, extension of a structural type or, in a shared brain, of `person`, removing or changing a core field, declaring a base field); a template in `types/` that belongs to neither a definition nor a built-in knowledge type (warning); `types/` in a brain on schema 1; files in `types/` are never checked as notes.
- A shared brain on an older schema than the core supports (info: `brain upgrade` is available). This adds an `info` severity next to `error` and `warning`; info findings never change the exit code.
- Generated MOC lists, `CODEOWNERS` and `links_to` out of date (`--fix` regenerates them, also inside conflict markers); area owners that aren't valid.
- Executable files inside a brain (warning); client skill or agent folders inside a brain — `.claude/`, `.github/skills/`, `.github/agents/`, `.agents/` (error: clients auto-load them); a brain `CLAUDE.md` other than the generated `@AGENTS.md` line (error); `.github/CODEOWNERS` in a brain (error: it shadows the generated root file); `docs/CODEOWNERS` (warning: redundant).
- Uncommitted changes in a `read` mount.
- Brain requires a newer core than pinned.
- Checks that need the network (owner validity, push rights) are skipped with a warning when offline or with `--offline`.

**Registry (v1).** A git repo that lists shared brains, one file per brain, so two registrations never conflict and a taken id is a filename that exists. Its location is a `registry:` field in `mesh.yaml`, set by `registry use` or `init --registry`.

```
registry.yaml                     # version: 1; marks the repo as a registry
brains/<id>.yaml                  # one entry per brain
README.md
.github/workflows/registry.yml    # check + merge
```

An entry is copied from the brain's `brain.yaml` under the same names: `id`, `name`, `url`, `description`, `topics` (optional), `owner` and `out_of_scope` (optional). `url` is the canonical HTTPS clone URL, `https://github.com/<owner>/<repo>.git`, so colleagues without SSH keys can clone it. `registry.yaml` with a `version` above 1 is refused: it needs a newer brain-mesh.

`brain-mesh register` opens a PR that adds one entry. The registry's workflow runs `registry check` through the pinned CLI, installed outside the pull request's checkout so nothing the PR commits can replace it: the entry must pass the schema, the file name and the repo name in `url` must equal the `id`, and nothing outside the layout may exist. **Only an addition merges on its own**: a PR that adds exactly one `brains/<id>.yaml` and touches nothing else. An edit, a removal or several files wait for a person, so nobody with write access can silently repoint an existing id. The merge is pinned to the commit the check passed (`--match-head-commit`). Everything works with the registry repo's default CI token; no GitHub App is needed. Before opening the PR, `register` also checks with the user's own credentials that the brain has a valid shared `brain.yaml` whose id matches the repo name, and that the user maintains the repo. These local checks are a convenience, not enforcement. The registry's default branch only changes through PRs; `registry new` sets that up when the user is an admin: a ruleset requiring a PR (0 approvals) and the `check` status, with force-push and deletion blocked. **The automatic merge is a convenience, not a security boundary**: a PR can edit the workflow itself, so the ruleset is what protects the registry. A company that needs a hard boundary requires reviews in GitHub's settings, with `CODEOWNERS` covering `.github/` as well as `brains/`, *Require review from Code Owners* turned on and at least one approval; it may also delete the `merge` job. None of this changes brain-mesh.

The agent uses the registry too: when nothing mounted answers a question, the ask skill runs `registry list --json` (without words; one key word only when the list is long), names the unmounted brains whose description or topics fit and offers to mount one read-only.

## 9. Compatibility

Brains stay plain markdown with YAML frontmatter, so they work in Obsidian, VS Code and on github.com; Obsidian-only features are allowed as views, never as content.

### 9.1 Editors

| Feature | Obsidian | VS Code |
| --- | --- | --- |
| Relative markdown links | yes | yes (ctrl+click) |
| Frontmatter | yes (Properties) | yes (as text) |
| Graph, backlinks | yes | needs an extension (e.g. Foam) |
| Wikilinks, embeds `![[…]]` | not used | not used |
| Dataview, Bases, Canvas | personal views only, never required | no |
| Callouts | avoid in shared brains | render as plain quotes |

The Obsidian vault is `brains/`; tooling, `node_modules` and instructions sit outside it at the workspace root. VS Code opens the workspace root.

### 9.2 Assistants

Verified against current client docs in [chunk 1 research](research/2026-11-chunk-01-research.md).

| Item | brain-mesh source | Claude Code | GitHub Copilot |
| --- | --- | --- | --- |
| Instructions | core template + `.local/*.md`, concatenated into root `AGENTS.md` | `CLAUDE.md` = `@AGENTS.md` | root `AGENTS.md` (no include syntax exists) |
| Brain rules | `brains/<id>/AGENTS.md` | via the brain's generated `CLAUDE.md` = `@AGENTS.md`, loaded on demand when notes there are read | nested `AGENTS.md` (VS Code Copilot harness, by default) |
| Skills | `.mesh/skills/<n>/`, `.local/skills/<n>/` | `.claude/skills/<n>/` | `.github/skills/<n>/` |
| Agents | `.mesh/agents/<n>.md`, `.local/agents/<n>.md` | `.claude/agents/<n>.md` | `.github/agents/<n>.agent.md` |
| Deterministic actions | — | `npx -y brain-mesh-ai-workspace@<pinned> … --json` | same |
| Support level | — | reference client: full scenario checklist | rendered and smoke-tested (full parity is in Later, 11) |

- Skills use the Agent Skills format; `name` equals the folder name (Copilot silently skips a mismatch) and `description` is required.
- Agents use a brain-mesh source format: frontmatter `name` (= file stem), `description`, `tools` from the abstract set `read | search | edit | execute`, mapped per client (`search` → Claude `Grep, Glob`; `execute` → Claude `Bash`, Copilot `execute`). `model` is omitted so both inherit the session model.
- Rendering writes only the entries in its render record; everything else in `.claude/` and `.github/` (e.g. `settings*.json`, `CLAUDE.local.md`) belongs to the user.
- The render record `.mesh/render.json` lists every managed entry (`managed`, `seed`, `block`) with the sha256 of what was rendered; `upgrade` uses it to find hand edits.
- Skills don't pre-approve the shell. The getting-started docs show how to auto-approve the `npx -y brain-mesh-ai-workspace@` prefix in each client, and skills batch work into few CLI calls (about 1 s each).

### 9.3 Platforms

- Windows and Linux are first-class: shared brains are real clones, never symlinks or submodules; paths handled with Node's `path`.
- Templates ship a `.gitattributes` forcing LF line endings so agent diffs stay clean across platforms.

### 9.4 Git hosts

The only supported host for now is github.com. Every host-specific call goes through one host adapter in the core, so adding another host (e.g. GitLab) means writing an adapter, not redesigning.

| Feature | Host-specific? | How it stays portable |
| --- | --- | --- |
| Clone, pull, push, branches | no, plain git | — |
| Create the private workspace repo (`init`) | yes, host API | adapter: create repo in the user's namespace |
| Open a PR (`contribute`, `register`) | yes, host API | adapter: create pull request |
| Push-rights and maintainer checks | yes, host API | adapter: get permission |
| Owners `@org/team` | syntax shared by GitHub and GitLab; validation needs the API | adapter: validate owner |
| `CODEOWNERS` | both read it, in different folders | generated at the repo root, which both read |
| Registry | a file in a git repo; registration is a PR | PR through the adapter |
| CI checks | workflow files are per host | checks stay CLI commands (`doctor --ci`); the generated `.github/workflows/brain-mesh.yml` is a thin wrapper |
| Newest github.com-only features | yes | never required |

Shared brain repos are created by the user, not by brain-mesh, so no org setting is needed.

## 10. Testing

- **CLI:** unit and integration tests (Vitest) against fixture brains and fixture workspaces in temp dirs, run in CI on Windows and Linux.
- **Skills and agents:** a fixture workspace and a written scenario checklist (e.g. ingest a meeting transcript, ask a cross-brain question, flag a person-judgement passage), run on Claude Code before each release. A scenario runner drives most of the checklist through `claude -p` and grades the answers; the rest stays by hand ([scenarios.md](scenarios.md)). Copilot gets a smoke test. Automated evals come later.

## 11. Roadmap

v0 proves the loop with one personal brain and one shared brain in a single team; everything company-wide comes after.

1. **v0: one team.** `init` (new and restore), `mount` by URL, `unmount`, `mounts`, `sync`, `doctor` (incl. MOC, `CODEOWNERS` and `links_to` generation), `search`, `brain new`, `brain publish`, `upgrade`; workspace and brain templates; `tools/` scaffold and mixed-commit hook; skills capture, ingest, ask, contribute; consistency-reviewer and people-policy-reviewer agents; github.com host adapter; Claude Code as reference client, Copilot rendered. *Done when:* one team has used a shared brain for a month and lookups answer real questions.
2. **v1: company rollout.** Registry (register via PR, mount by id), `links_to` auto-mount offer, note types defined in brains with schema 2, `brain upgrade` and the define-type skill (5.9), CI checks for shared brains. *Done when:* a second team mounts the first team's brain and links into it. Copilot stays rendered and smoke-tested (9.2); full parity moved to Later.
3. **v2: typed relations (proposed).** Schema 3: relations as link fields (`supersedes`, `depends_on`, `applies_to`, `part_of`), the `related` command, superseded notes marked in `search` and MOCs, and the ask skill's Follow step; see the [proposal](proposals/typed-relations.md) and ADRs [0005](adr/0005-typed-relations-are-link-fields.md) and [0006](adr/0006-no-frontmatter-extraction-cache.md). *Done when:* an ask about current state answers from the newest decision of a `supersedes` chain in a real brain.

### Later (parked ideas)

| Idea | What it would add |
| --- | --- |
| Company presets | A per-company layer between core and user: org defaults, extra instructions and skills. |
| App launcher | Users create small web apps in the workspace for repeatable tasks and views. |
| `promote` command | Move a personal note into a shared brain via PR and rewrite personal links; follows the type rules for writing into a brain (5.9). |
| Embeddings | Each brain's CI embeds summaries only; vectors published with the brain; plugs in behind `search`. |
| Remote reading | Read notes of unmounted brains via the GitHub API with the user's own credentials. |
| Mesh MCP server | One local MCP server over all mounted brains, shared by Claude and Copilot. |
| Staleness checks | Optional `review_by` field; `doctor` flags overdue notes to their area owner. |
| Obsidian plugin | Graph across brains, GitHub URL fallback for cross-brain links. |
| PR auto-merge rules | Lower review overhead for low-risk brain changes. |
| Registry by GitHub topic | Discover brains via topic search instead of a registry repo. |
| Automated skill evals | Replace the manual scenario checklist. |
| Copilot parity | Copilot runs the full scenario checklist, not only the smoke test (9.2). Moved out of v1 on 2026-12-21: Copilot Free's 50 requests a month don't cover a checklist run with retries. |

## 12. Decisions

Hard-to-reverse decisions are ADRs in [docs/adr/](adr/). Works-council consultation and org-admin visibility are handled in the rollout consulting, not in the software.

### Decided (2026-11-21)

- **People in shared brains:** names only for responsibilities, decisions and outcomes, enforced by the people-policy check (5.6). No rule in personal brains.
- **Open source:** the core is published on npm under the Apache 2.0 license.
- **Git hosts:** github.com only for now, behind a host adapter (9.4).
- **Daily notes** stay in personal brains.
- **Shared brain id** = repo name.
- **Shared brains:** anyone can create one; only maintainers of its repo should register it (checked by `register`, not enforced by CI).
- **Registry PRs** merge automatically when the format and id-uniqueness checks pass; no GitHub App. (Narrowed on 2026-12-05: only additions.)
- **Contributing** requires push rights on the brain repo; no fork-based contributions.
- **Notes without an area** go to `notes/`.

### Decided (2026-11-22)

- **Workspace + personal brain = one repo** in the user's own namespace of their company-managed account; replaces "personal brains in the company org" (ADR 0002).
- **Code** is allowed in core and workspace, never in brains (ADR 0003).
- **Generated brain content** travels in each PR, conflicts resolved by regeneration (ADR 0001).
- **Vault** is `brains/`; tooling stays at the workspace root.
- **One core template** for every organisation; presets parked; users get new features via `upgrade`, which is in v0.
- **`search`** is a deterministic v0 command; routing stays agent judgement.
- **Auth** via an installed, logged-in `gh`.
- **Tech stack:** TypeScript (ESM) on Node 22+, Vitest.
- **Shared brains** are created into an existing repo by default; local unpublished brains are possible and published later.

### Decided (2026-11-30)

- **Note types** are defined in the brain, in `types/`: custom types and additive type extensions of built-in knowledge types; structural types are fixed and `person` can't be extended in shared brains (ADR 0004).
- **Built-in types** are implied by the schema version, not copied into brains, and frozen per schema version; any change to them is a new schema version.
- **Type definitions** need schema 2. Brains reach it through a brain upgrade: automatically for the personal brain in `upgrade`, by PR through `brain upgrade <id>` for shared brains (replaces the planned `brain migrate`).
- **Templates** hold the body only; frontmatter comes from the type definition. A brain can replace the body template of a built-in knowledge type with its own `types/<type>.md`.
- **Writing a note into a brain** checks it against the target brain's types; nothing is mapped to another type without the user choosing it.

### Decided (2026-12-05)

- **The registry has one file per brain** (`brains/<id>.yaml`), not a single `registry.yaml`; `registry.yaml` only marks the repo and holds its version. `owners` becomes `owner`.
- **Only additions merge on their own.** Edits and removals wait for a person.
- **Registration is a branch and a PR in the registry repo**, so registrants need write access; no forks.
- **The registry's CI runs the pinned CLI** (`registry check`) instead of a script of its own; tightening is GitHub settings only.
- **Entry URLs are canonical HTTPS URLs.**
- **The ask skill offers registered brains** that might answer when nothing mounted does.
- **Left out for now:** `unregister`, a command to bump the registry's pin, several registries per workspace.

### Still open

None at the moment; new questions are added here as they come up.
