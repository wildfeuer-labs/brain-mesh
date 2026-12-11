# Chunk 17: `links_to` mount offer design

Status: approach agreed with Ramon on 2026-12-11. Builds spec 6.3, "On `mount`, brain-mesh offers to mount the `links_to` brains read-only as well (v1)".

## Intent

A shared brain links into other brains, and `doctor` records their ids in `links_to`. A user who mounts the brain but not the ones it links to hits links that resolve to nothing. The offer closes that gap at the moment it opens: right after a mount, the user learns which linked brains they lack and can mount each with one command.

Success (v1 breakdown, chunk 17): mounting a brain that links to an unmounted one offers it, and accepting mounts it as `read`.

## Goals

- `mount <id-or-url>` reports the brains in the mounted brain's `links_to` that aren't mounted, each with its registry URL and description when the registry has it.
- The text output names the command to mount them; the JSON gives an agent what it needs to ask.
- The workspace instructions (`AGENTS.md`) relay the offer after any mount the agent runs, and mount each accepted brain with `--mode read`.
- Folded-in minors:
  - chunk 9: tests for a commit or push failure after `mount`'s clone, and for a relative URL in `brain publish`;
  - chunk 4: healing a `links_to`-only merge conflict keeps the key where it was in `brain.yaml`.

## Non-goals

- Mounting the linked brains in the same command (approach B below).
- Following links more than one level. Mounting a linked brain makes its own offer, so the user can follow links step by step.
- Guessing a URL for an id the registry doesn't list (for example a sibling repo in the same org).
- Offers from `sync`, `init` in restore mode or `mounts`.

## Anti-goals

- A mount that fails, or reports failure, because of the offer. The mount is committed before the offer is worked out; a registry that is missing, unreachable or invalid only changes what the offer can say.
- Prompting in the CLI. The CLI stays non-interactive; people and agents act on its output.

## Approaches considered

1. **Report the offer** (chosen). `mount` returns the unmounted linked brains in `data.linked` and a hint in its text; accepting is a separate `mount <id> --mode read` per brain. Every command still clones one brain, so `mount`'s failure handling is unchanged and the chunk 9 tests cover the whole path. It matches how the ask skill already offers registered brains.
2. **A `--with-links` flag.** One command mounts the brain and its linked brains in one commit. Quicker to type, but a failure on the third clone needs rules for what is kept or rolled back, and more tests. Not chosen.

## Design

### `mount` output

After the mount is recorded (commit and push), `mount` reads `links_to` from the manifest `cloneBrain` already parsed. It drops `personal`, the brain itself and every id already in `mesh.yaml`. The remaining ids, in `links_to` order, are the offer.

When the offer is not empty, `mount` looks the ids up in the registry with `loadRegistry`:

```jsonc
"linked": [
  { "id": "brain-handbook", "url": "https://github.com/acme/brain-handbook.git", "description": "Company handbook", "registered": true },
  { "id": "brain-sre", "url": null, "description": null, "registered": false }
]
```

- `linked` is always present: `[]` when there is nothing to offer.
- `registered: false` means no registry is set, or the registry has no entry for the id.
- No registry set (`E_NO_REGISTRY`): every entry is unregistered, no warning.
- Registry warnings (`W_REGISTRY_STALE`, `W_REGISTRY_ENTRY_INVALID`) pass through.
- Any other registry failure (clone fails, `E_NOT_A_REGISTRY`): every entry is unregistered, plus a warning `W_LINKED_UNRESOLVED` that says why. The mount still succeeds.

Text output adds one line per case after the mount line, for example:

```
Mounted brain-platform (read) at brains/brain-platform/, committed and pushed.
brain-platform links to brains you haven't mounted: brain-handbook (Company handbook). Mount with: brain-mesh mount brain-handbook
Not found in a registry: brain-sre; mount it by git URL if you know it.
```

### Workspace instructions and the ask skill

The rule lives in the workspace `AGENTS.md` (*How to work here*), because an agent asked to "mount X" reads the workspace instructions but never triggers the ask skill, which fires on questions. After any `mount`, the agent reads `data.linked`. For registered entries it names each with its description and asks whether to mount it read-only too, and runs `mount <id> --mode read --json` after a yes. It names unregistered entries as linked but not found in a registry. The ask skill's *No answer* section points to that rule after the mount it runs, in one sentence that doesn't split the no-answer flow. The existing "covered in brain X, which you don't have mounted" rule stays.

### Chunk 4 minor: `links_to` keeps its position

`stripLinksToConflicts` deletes a `links_to`-only conflict hunk, and `withLinksTo` then appends the key at the end of the file. The healed file instead keeps one side's `links_to:` line at the hunk's position (the hunk's first line), so `withLinksTo` rewrites it in place. Spec 4 ruling 10 (the key keeps its position) holds.

### Chunk 9 minor: tests

- `mount`: a commit failure after the clone, and a push failure after the clone, each checked for what is left: the clone, the `mesh.yaml` entry, the commit, and the message.
- `brain publish` with a relative URL: resolved against the working folder and recorded as an absolute path, the way `mount` does.

If a test shows a real bug, the fix goes in this chunk.

### Docs and scenarios

- Spec 6.3: describe the report-and-accept offer and the registry lookup.
- `getting-started.md`: a short note on the offer after mounting.
- README: the `mount` row of the *Commands* table mentions the offer, and `W_LINKED_UNRESOLVED` if the README lists warning codes.
- A scenario R5 in `scenarios/`: from a second workspace, mount a brain whose `links_to` names a registered, unmounted brain; the agent offers it and, after a yes, mounts it as `read`.
- v1 breakdown: chunk 17 status; tick both minors in the v0 breakdown.

## Left to the builder

- Where the offer helper lives (`src/mount/` is the natural place) and how it is unit-tested apart from the command.
- The exact wording of the text lines and the warning.
- How the R5 fixture brain gets a `links_to` that names a registered brain.
- The release version (an alpha for the R5 run, then the release), following `docs/releasing.md`.
