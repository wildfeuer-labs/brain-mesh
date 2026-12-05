# brain-mesh

brain-mesh gives every user an AI workspace with a personal brain and mounted shared team brains, all plain markdown in git, usable from Claude Code, GitHub Copilot and Obsidian. See the [specification](docs/spec.md) and the [glossary](GLOSSARY.md).

## Why brain-mesh

Your team's knowledge lives in people's heads, chat threads, meeting notes and a wiki nobody trusts. Ask an AI assistant about it and it either knows nothing or forgets after the session. Writing things down takes effort, so people stop; what does get written goes stale, because nobody owns it.

brain-mesh turns that knowledge into **brains**: folders of plain markdown notes in git that your AI agent reads, writes and keeps tidy for you. You keep a personal brain for your own notes, and you mount your team's shared brains next to it. Your agent then works across all of them. It files a meeting transcript into the right notes, answers "what did we decide about X?" with links to the source, and proposes updates to the team's brain as pull requests that a human reviews.

### Core features and what they give you

- **Your agent does the filing.** Paste a thought, a link or a transcript and say *capture*; later say *ingest* and the agent turns it into structured notes: decisions, how-tos, people, topics. It shows you the proposal first and writes only what you approve. You get a well-kept second brain without the busywork of keeping one.
- **Answers from your team's knowledge, with sources.** Ask a question and the agent picks the brains likely to know, searches them and answers with links to the notes it used. When nothing answers it, it tells you who owns that topic and whom to ask. You stop digging through wikis and chat history, and you can check every answer.
- **Personal and shared brains in one place.** Your personal brain is yours alone. Shared brains belong to teams, and you mount each one either to read or to contribute. One workspace, one agent, every brain you need, and knowledge crosses team boundaries without a central wiki.
- **Every shared change is reviewed.** Changes to a shared brain always go through a pull request. Before it opens, the generated structure is checked and the changed notes are screened for remarks about people that don't belong in a team brain; a reviewer agent can also find contradictions and duplicates on request. The brain's owner reviews it and stays accountable for it being true. A shared brain stays trustworthy because nothing lands unreviewed.
- **Plain markdown in git, no lock-in.** No server, no database, no proprietary format. Brains are ordinary repositories: history, diffs, branches and backups come for free, and the same folder opens as an Obsidian vault. Your knowledge outlives any tool, including this one.
- **Consistent structure, checked automatically.** Every brain has areas, maps, note types with required fields, and generated tables of contents. `brain-mesh doctor` finds broken structure and fixes what can be regenerated. Teams can define their own note types, such as runbooks or recipes. Your agent always knows where a note belongs, and so do people browsing the brain.
- **Works with the tools you already use.** Claude Code, GitHub Copilot in VS Code and Obsidian. One command sets everything up, and new features reach you through `brain-mesh upgrade` without overwriting your notes or your own changes.

### How it works

`brain-mesh init` creates your **workspace**, a private git repo holding your personal brain, the instructions and skills your agent follows, and `mesh.yaml`, which lists the shared brains you have mounted. Each shared brain is its own repo, cloned into `brains/<id>/`. The `brain-mesh` CLI does everything that must be exact: creating, mounting, syncing, committing and checking brains. Your agent does the judgement work, such as what a note says and where it goes, and you approve it.

## Get started

Needs Node 22.12 or newer, git, and the GitHub CLI (`gh`) logged in. Install the `brain-mesh` command once:

```bash
npm install -g brain-mesh-ai-workspace
```

Then, in an empty folder:

```bash
brain-mesh init
```

This creates a private repo `ai-workspace` on your GitHub account and pushes the workspace to it. Open the folder in Claude Code or VS Code with Copilot and ask it to capture a thought, ingest an inbox item, or answer a question from your notes; the folder is also an Obsidian vault. Shared team brains are mounted and synced, and changes to them go through pull requests.

`mesh.yaml` pins the brain-mesh version, and commands that change the workspace refuse with `E_PIN_MISMATCH` when the installed `brain-mesh` is another version: install the pinned one with `npm install -g brain-mesh-ai-workspace@<version>`. Your agent doesn't use the installed command: its skills run exactly the pinned version through `npx -y brain-mesh-ai-workspace@<pinned version>`, so installing another version never changes what the agent runs.

[docs/getting-started.md](docs/getting-started.md) walks through the rest: opening the workspace, letting your agent run the CLI, joining your team's brain, a second machine and upgrading. Contributing to brain-mesh itself follows [AGENTS.md](AGENTS.md); releases follow [docs/releasing.md](docs/releasing.md).

## Commands

Every command takes `--json` and then prints exactly one JSON envelope on stdout.

`mount`, `unmount`, `brain new`, `brain publish` and `upgrade` commit `mesh.yaml` and `.gitignore`. They refuse with `E_WORKSPACE_DIRTY` while you have your own uncommitted edits in either file; brain-mesh's own block in `.gitignore` doesn't count.

| Command | Does |
| --- | --- |
| `brain-mesh version` | Print the version |
| `brain-mesh init [--name <repo>] [--remote <url>]` | Create a workspace in the current empty folder: personal brain, `AGENTS.md`, skills, git with a pre-commit hook. Without `--remote` it creates a private GitHub repo (`ai-workspace` by default) through `gh` and pushes to it |
| `brain-mesh init` (in a clone) | Restore a workspace you cloned with `git clone`: render the managed files, set the pre-commit hook, clone every mounted brain. Refuses with `E_PIN_MISMATCH` when `mesh.yaml` pins another version, and names that version |
| `brain-mesh mount <git-url> [--mode read\|contribute]` | Clone a shared brain into `brains/<id>/` (the id is the repo name), record it in `mesh.yaml`, commit and push the workspace. Default mode `read`; `contribute` first checks you can push to it on GitHub |
| `brain-mesh mounts` | List the personal brain and every mount: mode, url, whether it is published and cloned, its description |
| `brain-mesh unmount <id> [--force]` | Remove a mount from `mesh.yaml`, commit and push, then delete `brains/<id>/`. Refuses while the clone has uncommitted, untracked, stashed or unpushed work, or the brain is unpublished, unless `--force` |
| `brain-mesh upgrade [--to <version>] [--dry-run] [--accept <path>...]` | Move the workspace to the installed version: install the new one first (`npm install -g brain-mesh-ai-workspace@<new>`). It bumps the pin in `mesh.yaml` and re-renders the managed files. `.local/`, `tools/` and your other files stay untouched, and so do your notes. `brains/personal/` gets its schema upgrade in a second commit: a type collision stops the command first, and uncommitted changes in the personal brain (outside `inbox/` and `daily/`) skip that step with `W_BRAIN_UPGRADE_SKIPPED`. If that step fails, it is undone and the workspace upgrade is still pushed. Shared brains are left alone. Hand edits to managed files are replaced and shown as a diff, and so is a change to a core skill or agent you override in `.local/`. Template files you edited (`.gitattributes`, `brains/.obsidian/app.json`) are kept unless you pass `--accept <path>`; for `app.json`, accepting adds the new settings and keeps yours. Commits `mesh.yaml`, `AGENTS.md`, `.gitignore` and those template files, then pushes. `--dry-run` shows everything and changes nothing. `--to <version>` only confirms the version you meant: it refuses unless it is the installed one. A `.mesh/render.json` written by a newer brain-mesh is refused with `E_DOWNGRADE` |
| `brain-mesh brain upgrade <id> [--to <schema>] [--dry-run]` | Move a shared brain you can contribute to to a newer schema: check type extensions for collisions, bump `schema`, seed `types/`, regenerate. A published brain gets a pull request, an unpublished one a direct commit. `doctor` points to it as an `info` finding |
| `brain-mesh sync` | Pull and push the workspace, then clone missing mounts and fast-forward the rest. A mount with local changes, local commits, another branch or a broken remote is left alone with a warning; the others still sync |
| `brain-mesh brain new <url-or-id> --description <text> [--owner <owner>] [--name <title>]` | Create a shared brain and mount it to contribute. With the URL of an empty repo it pushes the brain there; with an id it stays local until `brain publish`. Owner defaults to you. If a later step fails after the push, the error says to `mount` the URL to get the brain back |
| `brain-mesh brain publish <id> <git-url>` | Push a local brain to an empty repo whose name is the brain id, and record its url |
| `brain-mesh commit [brain] -m <message> [--body <text>] [--dry-run]` | Commit a brain's changes by its route. Personal (the default): commit only `brains/personal/` (other changes stay staged as they were), pull with rebase and push, and report how many commits went out (`pushedCommits`). If the commit fails, what you had staged is put back exactly. A published shared brain mounted `contribute`: check it with `doctor`, branch `mesh/<user>/<slug>` from fresh `origin/<default>`, push and open a pull request (title: the message's first line; description: `--body`, else the rest of the message), then return the clone to its default branch. Commits you made in the clone yourself go into the pull request as they are, with no extra commit. An unpublished shared brain: a direct commit, not pushed. A `read` mount: refused. `--dry-run` runs the offline checks and lists the files and the planned branch |
| `brain-mesh search <query...> [--brain <ids>] [--limit <n>]` | Find notes containing every word of the query; title and summary hits rank first. `--brain` takes comma-separated brain ids; default limit 20 |
| `brain-mesh doctor [brain] [--fix] [--offline]` | Check every brain, or one brain, in the workspace; exits 1 when it finds an error. `--fix` regenerates out-of-date generated content (`links_to`, MOC lists, `CODEOWNERS`, the generated part of `AGENTS.md`, a missing `CLAUDE.md`). A `links_to` it can't rewrite without changing the rest of `brain.yaml` is reported as `generated-block-invalid` instead of written. `--offline` skips the checks that need GitHub (owners, push rights). Findings are errors, warnings or info; only errors change the exit code. Finding codes: [docs/doctor-checks.md](docs/doctor-checks.md) |

## Development

Requires Node 22.12 or newer.

| Command | Does |
| --- | --- |
| `npm run build` | Compile `src/` to `dist/` |
| `npm run typecheck` | Type-check sources and tests |
| `npm test` | Run unit and end-to-end tests |
| `npm run test:unit` | Unit tests only |
| `npm run test:e2e` | Pack the package and run it through `npx` |

To try a local build as the `brain-mesh` command, run `npm run build` and `npm link`; `npm install -g brain-mesh-ai-workspace` goes back to the published one.

Licensed under Apache 2.0.
