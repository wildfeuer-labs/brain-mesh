# Chunk 16: Registry design

Status: decisions agreed with Ramon on 2026-12-05. Builds spec section 8, "Registry (v1)", and amends it where noted.

## Intent

A company runs many shared brains, and a user can only mount the ones they know about. The registry is the company's list of shared brains, so that:

- a user can find and mount a brain by id instead of hunting for its URL;
- an agent that can't answer from the mounted brains can say "I don't have this, but `brain-sre` describes itself as covering on-call; want me to mount it?". **This lookup is a headline feature**, and the README's *Why brain-mesh* presents it as one.

Success (v1 breakdown, chunk 16): a brain is registered by PR, the PR merges by CI, and a second workspace mounts it by id.

## Goals

- `brain-mesh registry new <empty-repo-url>` sets up a registry repo, the way `init` sets up a workspace and `brain new` sets up a shared brain.
- `register <id>` opens a PR adding one entry; the registry's own CI checks its form and merges it automatically.
- `registry use <url>` and `init --registry <url>` point a workspace at a registry.
- `registry list [words…]` shows registered brains; `mount <id>` mounts one by id.
- The ask skill offers registered brains that might answer a question nobody mounted can.

## Non-goals

- `unregister`, and a command to update the registry's pinned brain-mesh version (both by hand, documented).
- `register <url>` for a brain you haven't mounted.
- Fork-based registration.
- Several registries per workspace.
- Enforcing maintainership in CI. `register` checks it locally as a convenience (spec 8).

## Anti-goals

- Anyone with write access to the registry can silently repoint an existing id at another repo. Only additions merge on their own.
- Companies must patch brain-mesh to make registration stricter. Tightening is GitHub settings only.
- `sync` or a restore needs the registry. `mesh.yaml` keeps recording the URL.

## Approaches considered

1. **Branch on the registry repo** (chosen). Everyone who registers has write access to the registry repo; `main` only changes through PRs. `register` pushes a branch and opens a PR; CI runs on a normal `pull_request` with the default token. It matches the "no forks for contributing" decision.
2. **Fork-based PRs.** No write access needed, but CI has to run on `pull_request_target`, which is harder to keep safe, and EMU orgs often block forks.

For the check itself: **the pinned CLI** (`npx -y brain-mesh-ai-workspace@<pin> registry check`), chosen, against a self-contained script in the registry repo, which would duplicate `register`'s validation and drift from it.

For the layout: **one file per brain** (`brains/<id>.yaml`), chosen, against the spec's single `registry.yaml`. With one file, two registrations at the same time conflict, and `--auto` leaves the second stuck. With one file per brain they never conflict, and a taken id is a filename that already exists.

For reading the registry: **a cached clone** in `.mesh/registry/`, chosen, against the GitHub contents API, which would tie it to github.com and need a fake in every test.

## Design

### Registry repo

```
registry.yaml                     # version: 1 (marks the repo as a registry; nothing else)
brains/<id>.yaml                  # one entry per brain
README.md                         # how to register, how to tighten the rules, how to bump the pin
.github/workflows/registry.yml    # check + merge
```

An entry mirrors `brain.yaml` under the same names: `id`, `name`, `url`, `description`, `topics` (optional), `owner`, `out_of_scope` (optional). The spec's "owners" becomes `owner`. `url` is the canonical HTTPS clone URL, `https://github.com/<owner>/<repo>.git`, built from the host's repo reference, so colleagues without SSH keys can clone it. When the host doesn't recognise the URL (local paths in tests), the URL is kept as it is.

`registry.yaml` with a `version` above 1 is refused with a message naming the need for a newer brain-mesh.

### Workflow

On `pull_request` to the default branch:

- **`check`** (permissions `contents: read`): checks out with full history and runs `npx -y brain-mesh-ai-workspace@<pin> registry check --base <base sha>`. When `GITHUB_OUTPUT` is set, the command writes `auto_merge=true|false` to it.
- **`merge`** (needs `check`, `if: auto_merge == 'true'`, permissions `contents: write`, `pull-requests: write`): `gh pr merge <n> --auto --squash`. If GitHub refuses `--auto` because the PR is already mergeable, it falls back to `gh pr merge <n> --squash`. A company that adds required reviews gets "merges once approved" with no change to brain-mesh.

`<pin>` is the version that ran `registry new`.

### `registry check [--base <ref>]`

Run in a registry repo. Errors (exit 1, `E_REGISTRY_INVALID`, one line per problem):

- `registry.yaml` is missing or has the wrong version;
- an entry fails the entry schema;
- a filename stem isn't the entry's `id`;
- the repo name in `url` isn't the `id`;
- any file outside the layout under `brains/`.

With `--base`, it also classifies the change against `git diff --name-status <base>...HEAD`. It is an **addition** when it adds exactly one file `brains/<id>.yaml` and touches nothing else. `auto_merge` is true only for an addition with no errors. Changes and removals pass the check but wait for a human.

### `registry new <empty-repo-url>`

1. Refuses a non-empty remote (`E_REMOTE_NOT_EMPTY`, as in `brain new`).
2. Builds the files in a temp folder, commits "Set up brain-mesh registry" and pushes the default branch.
3. When the host says you're an admin, it turns on the repo settings: allow auto-merge, delete the branch on merge. It also adds a ruleset on the default branch: changes only through a PR (0 approvals), required status check `check`, no force-push, no deletion. Otherwise, or when GitHub refuses (for example, rulesets on a private repo of a free org), it warns `W_REGISTRY_SETTINGS_SKIPPED` and lists the steps to do by hand.
4. Run inside a workspace, it then does `registry use <url>`.

### `registry use <url>` and `init --registry <url>`

These set `registry:` in `mesh.yaml` (a new optional field, also in `mesh.schema.json`), check that the URL holds a `registry.yaml`, then commit and push `mesh.yaml` like `mount` does (`E_WORKSPACE_DIRTY` and the pin check apply). `init --registry` writes the field into the new workspace's first commit. In restore mode it is a usage error that names `registry use`.

### Reading the registry

`.mesh/registry/` is a shallow clone, already ignored through `.mesh/`. Each use fetches and resets it to the remote's default branch; it is brain-mesh's own folder, so a reset is fine here. When the folder's remote isn't `mesh.yaml`'s `registry:`, it is replaced. When the fetch fails and a copy exists, the command uses it and warns `W_REGISTRY_STALE`. With no copy, the fetch error stands. An invalid entry is skipped with `W_REGISTRY_ENTRY_INVALID`.

With no `registry:` set, `registry list`, `register` and `mount <id>` refuse with `E_NO_REGISTRY` and a hint to run `registry use <url>`.

### `registry list [words…]`

One line per brain: `id  name: description`, with `(mounted: read|contribute)` where it applies. `--json` gives the full entries plus `mounted`. Words filter case-insensitively: every word must appear in the id, name, description, topics or `out_of_scope`.

### `mount <id>`

An argument that matches the brain id pattern is a registry id; a local brain in the current folder is written `./brain-x`. An unknown id is `E_NOT_REGISTERED`. The entry's URL then goes through the existing `mount <url>` path unchanged, including the push-rights check for `--mode contribute`, and `mesh.yaml` records the URL.

### `register <id> [--update]`

1. The brain is a mount with a `url` (`E_UNKNOWN_BRAIN` otherwise; an unpublished brain gets "publish it first").
2. Fetches the brain and reads `brain.yaml` from origin's default branch. It must pass the shared manifest schema with an `id` equal to the mount id and the URL's repo name (`E_NOT_A_BRAIN`).
3. The host permission on the brain repo must be `admin` or `maintain` (new `E_NOT_MAINTAINER`). A URL the host doesn't recognise warns `W_MAINTAINER_UNCHECKED` and goes on.
4. Reads the registry:
   - the same id with the same URL and fields says "already registered";
   - the same id with a different URL is `E_ID_TAKEN`;
   - the same id with changed fields says to use `--update`;
   - `--update` on an id that isn't registered is `E_NOT_REGISTERED`.
5. Clones the registry into a temp folder and creates the branch `mesh/<user>/register-<id>` (`update-<id>` for `--update`). It writes `brains/<id>.yaml`, commits "Register <id>" or "Update <id>", pushes and opens a PR through the host. When that branch already exists on the remote, it reports the open PR's URL from the host and creates nothing. A registry URL the host doesn't recognise is refused before anything is pushed, with `E_NOT_SUPPORTED`, as `contribute` does. Tests reach local repos through `https://github.com/…` URLs rewritten by the `githubAlias` helper.

### Ask skill

Step 5, "No answer", gains a step: run `registry list --json <key words>`. Name the brains that aren't mounted whose description or topics fit, with their description, and offer `mount <id>` read-only; mount only on a yes. When `E_NO_REGISTRY` comes back, skip the step quietly.

### Host additions

These are behind the `Host` interface and faked in the unit tests:

- `setRepoSettings(repo, { allowAutoMerge, deleteBranchOnMerge })`;
- `protectDefaultBranch(repo, requiredCheck)`;
- `findPullRequest(repo, head)`, which returns the URL or null.

The first two return `'applied' | 'forbidden'` rather than throwing on 403 or 404.

### Minors folded in

- `githubRepoOf` accepts `https://user@github.com/…`, `ssh://git@github.com:22/…`, user-less scp `github.com:o/r.git`, and SSH host aliases `github.com-<alias>`. The alias rule is my call: it is the common convention for several keys.
- `Owner` uses the `GitHubLogin` rules for the login and org part.
- A test for an unreachable URL through `mount`.
- The stale "0.2.1 waits for publishing" line in the v1 breakdown.

### Docs

- **README:** *Why brain-mesh* gets the registry and the agent's "I know a brain that might have it" lookup as a standout feature, and the "registry is planned" sentence goes. The *Commands* table gets the new commands and `mount <id>`.
- **Getting started:** a "Setting up a registry" section, including how to tighten it (required reviews, CODEOWNERS on `brains/`, removing the `merge` job) and how to bump the pin.
- **Spec:** section 8 (file per brain, `owner`, auto-merge only for additions), the command table, section 4's `mesh.yaml` sketch, and the 5.2 wording.
- **GLOSSARY:** *Registry* and *Registry entry*.
- **Scenarios:** an **R** section for a real run on wildfeuer-labs.
- **Breakdowns:** ticks for the folded-in minors.

### Release

0.3.0. An alpha on `next` first, because the R scenarios need a published pin in the registry workflow. Publishing is Ramon's step.

## Left to the builder

- Exact text of messages and the registry README.
- Whether the temp clones live under the OS temp folder or `.mesh/`.
- How the entry JSON schema is produced (follow `src/schemas/json-schema.ts`).
- The e2e coverage beyond the R scenarios.
- Whether `gh pr merge --auto` on an already-mergeable PR merges at once or errors, which decides if the fallback ever runs. Verify on the sandbox; keep the fallback either way.
