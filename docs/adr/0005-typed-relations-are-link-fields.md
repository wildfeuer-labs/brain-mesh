# Typed relations are link fields in the type system

Status: Proposed (2026-12-21) · [proposal](../proposals/typed-relations.md)

A typed relation between notes is a frontmatter field of kind `link` or `links`, and the field name is the relation's name. The core defines four relations (`supersedes`, `depends_on`, `applies_to`, `part_of`) as optional base fields of the knowledge types in schema 3; a brain adds more by declaring link fields in `types/`. A relation is stored on the note it starts from only, and agents propose relations in the proposals users already approve; `doctor` checks them but never infers them. We chose the type system because it already gives validation, templates, the generated types block in `AGENTS.md`, link checks and per-brain extension, so relations need no format of their own. We rejected a separate `relations:` map (a second, unchecked schema next to the type system), a typed *Related* section in the body (hard to parse reliably, and the prose reason would compete with the relation), a TTL/RDF file as the store (a second source of truth that humans can't review in a PR), and ontologies inferred automatically by an LLM (not deterministic, which breaks ADR 0001, and each brain would invent different predicates so graphs across brains wouldn't line up).

## Consequences

- Adding the core relations changes the built-in types, so it ships as schema 3 and needs a brain upgrade (ADR 0004). A brain field with a core relation's name and a link kind is dropped as compatible; any other kind blocks the upgrade.
- Any `link` field a brain already declared becomes a relation that `related` returns, which is intended.
- Storing one direction only means the reverse is computed on read; nothing has to keep two notes in sync.
- Obsidian doesn't rewrite frontmatter paths when a note moves, so `doctor --fix` repairs a broken target by its unique file stem. With no or several candidates it stays an error.
- A shared vocabulary in the core is what makes relations across brains comparable; brains should prefer core names over their own.
