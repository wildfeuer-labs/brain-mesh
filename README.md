# brain-mesh

brain-mesh gives every user an AI workspace with a personal brain and mounted shared team brains, all plain markdown in git, usable from Claude Code, GitHub Copilot and Obsidian. See the [specification](docs/spec.md) and the [glossary](GLOSSARY.md).

## Why brain-mesh

Your team's knowledge lives in people's heads, chat threads, meeting notes and a wiki nobody trusts. Ask an AI assistant about it and it either knows nothing or forgets after the session. Writing things down takes effort, so people stop; what does get written goes stale, because nobody owns it.

A markdown second brain in git is a good start, but it stays one person's brain. brain-mesh connects brains across teams: you keep a personal brain and mount the shared brains of the teams you work with, so your agent can find and add knowledge across team boundaries. Shared brains stay healthy as many people write to them, a new user starts with everything set up, and every user can extend the workspace with their own tools.

### What sets it apart

- **Brains connected across teams, with clear read and contribute roles.** Each team's knowledge lives in its own shared brain, and you mount the ones you need next to your personal brain. You mount a brain to *read* or to *contribute*: your agent never proposes changes to a brain you only read, and `contribute` is checked against your push rights. Notes link across brains, and when an answer lives in a brain you haven't mounted, the agent says which one. Your agent answers from your team's knowledge and the neighbouring teams' with sources, and when nothing answers a question it names the owner to ask.
- **Answers from what is current, not from what was written first.** A note can say that it replaces another note, depends on it, applies to it or is part of it. Your agent proposes these relations while it files your notes, and you approve them. Ask how something works today and the answer comes from the newest decision, with the older ones as history, even when only an old note matches your words. Ask what a change would affect and the agent finds the notes that depend on it.
- **A registry that knows where the knowledge lives.** A team registers its brain once, and anyone finds and mounts it by id instead of hunting for a git URL. The real payoff is the dead end: when nothing you have mounted can answer, your agent no longer stops at "I don't know". It says "I don't have that, but `brain-sre` covers on-call and might", shows what that brain says about itself, and offers to add it to your workspace. You say yes and the knowledge map grows by one brain. Mounting a brain also offers the brains it links to. Registering is a pull request that merges on its own when the entry is well-formed, so nobody waits for an admin. A company that wants more control requires reviews or code owners in GitHub's settings, and brain-mesh needs no change.
- **Built-in health checks keep quality from drifting.** `brain-mesh doctor` checks every brain against more than 50 rules: notes in the right folders with the right type and required fields, no broken or dangling links, no `supersedes` or `part_of` chain that goes in a circle, valid owners who can actually review, no code or client config hidden in a shared brain. With `--fix` it regenerates what can drift, such as tables of contents, cross-brain links, `CODEOWNERS` and agent instructions, and it repairs a relation to a note that moved when it can tell where the note went. Your agent runs it after every write, and a shared-brain change is checked again before its pull request opens. A shared brain's pull requests run the same checks in GitHub Actions. A brain with many writers keeps the same structure as on day one. `doctor` checks structure and consistency; whether a note is still true is the owner's call, and every shared change reaches them as a reviewed pull request.
- **Ready to work from the first command.** `brain-mesh init` sets up a workspace with a structured personal brain, instructions for Claude Code and GitHub Copilot, an Obsidian vault and skills for the everyday work: *capture* a thought or transcript, *ingest* it into structured notes, *ask* a question across your brains, *contribute* a change to a team, *define a type* for a new kind of note. The rest needs no commands either: ask for the latest of all your brains, or to mount, create or publish one, and the agent knows which `brain-mesh` command does it, and asks first before anything that deletes, pushes or opens a pull request. The agent shows its proposal and writes only what you approve. There is no structure to design and no prompt to write before you can start.
- **A workspace you can extend.** Next to your notes, the workspace holds your own tooling: scripts and tools in `tools/` (scaffolded with TypeScript and tests), your own skills and agents, and extra agent instructions in `.local/`. A skill of your own can replace a core one of the same name. Teams can add their own note types and fields to a shared brain. `brain-mesh upgrade` brings new core features and leaves your additions in place, and shows the diff when a core skill you replaced has changed. Code stays in the workspace and never in a shared brain, so mounting a brain never runs someone else's code on your machine.

All of it is plain markdown in git, with no server or database: brains are ordinary repositories that open in Obsidian, and shared changes go through pull requests that the brain's owner reviews.

### How it works

`brain-mesh init` creates your **workspace**, a private git repo holding your personal brain, the instructions and skills your agent follows, and `mesh.yaml`, which lists the shared brains you have mounted. Each shared brain is its own repo, cloned into `brains/<id>/`. The `brain-mesh` CLI does everything that must be exact: creating, mounting, syncing, committing and checking brains. Your agent does the judgement work, such as what a note says and where it goes, and you approve it.

## Get started

Needs Node 22.12 or newer, git, and the GitHub CLI (`gh`) logged in with the `workflow` scope (`gh auth login -s workflow`, or `gh auth refresh -h github.com -s workflow` for an existing login), so pushes can carry a shared brain's CI workflow. Install the `brain-mesh` command once:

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

## Skills and agents

`brain-mesh init` installs five skills and two reviewer agents into your workspace, for Claude Code (`.claude/skills/`, `.claude/agents/`) and GitHub Copilot (`.github/skills/`, `.github/agents/`). You don't need to name them: ask in plain words and your agent picks the right one. In Claude Code you can also call a skill by name, for example `/capture`.

A typical day runs **capture → ingest → contribute**: keep raw material quickly, turn it into notes when you have time, and share what the team should know. **ask** works at any time, and **define-type** comes in when a new kind of note needs its own fields.

| Skill | What it does | Use it when |
| --- | --- | --- |
| `capture` | Saves raw input verbatim to `brains/personal/inbox/` and commits it | You want to keep something now and decide what it means later |
| `ingest` | Turns an inbox item or the chat into proposed notes, and writes only what you approve | You want a capture, transcript or article filed as knowledge |
| `ask` | Answers from your mounted brains with links to the notes, and never writes | You want to know what you or your team already know |
| `contribute` | Checks your changes to a shared brain and opens a pull request after you agree | Notes in a shared brain are ready for the team |
| `define-type` | Designs a new note type with you, or shows that a simpler option does the job | You want a new kind of note, or more fields on an existing one |

### capture

Drops a thought, link, pasted notes or a meeting transcript into the personal brain's inbox, unchanged: no summary, no reformatting. It creates one file, `brains/personal/inbox/<date>-<slug>.md`, and commits and pushes it. It never edits an existing file and never writes to a shared brain.

Use it when speed matters more than structure, for example in a meeting or when an idea comes up mid-task.

> "Capture this: try Renovate's grouped updates for the platform repos."

### ingest

Reads an inbox item (or what you pasted into the chat), searches your brains for related notes, and shows one proposal grouped as **decisions**, **updates to existing notes**, **new notes** and **open questions**, each with a quote from the source so you can check it. You accept, edit or reject each item; only then does it write. A note goes to your personal brain unless it clearly belongs in a shared brain you contribute to, and then it hands over to `contribute`. It extends existing notes instead of creating near-duplicates. When the input replaces a recorded decision, it proposes a new decision that `supersedes` the old one, which stays as history; each relation it proposes comes with a one-line reason. Raw transcripts stay in your personal brain.

Use it to turn captures into lasting knowledge, for example once a week or after a meeting.

> "Ingest the inbox." · "File this transcript from today's platform sync."

### ask

Answers a question from the notes in your personal brain and the shared brains you mounted, links every note it used, and names the brains it searched. When a note was replaced, it follows the chain to the newest one, answers from that and names the older ones as history. When two current notes disagree, it shows both and says which is newer. When nothing answers, it looks in the registry for a brain that might ("I don't have this, but `brain-sre` covers on-call. Mount it to read?"), and otherwise names the owner to ask. It never writes anything.

Use it instead of searching folders yourself, for anything you, your team or a neighbouring team may have written down.

> "What did we decide about runner caching?" · "How do we rotate the deploy keys?" · "What breaks if we change the runner pools?"

### contribute

Brings approved changes in a shared brain to its team. It checks that you mounted the brain to contribute (for a `read` mount it offers to keep the note in your personal brain), checks that the note's type fits the target brain, proposes relations to the notes already there, runs `doctor --fix`, has the `people-policy-reviewer` check the changed files, and shows you the title, description and files of the pull request. It opens the pull request only after you agree. An unpublished brain gets a direct commit instead.

Use it when you wrote notes in `brains/<id>/`, or want to share a personal note with a team. `ingest` calls it for you when a note's target is a shared brain.

> "Share my runner cache note with brain-team-platform." · "Open a PR for these changes."

### define-type

Helps you decide whether a new note type is worth it. It first looks at the notes already in the brain for a group that repeats the same fields, then weighs three simpler options (a map, an existing type, or extra fields on `note`, `decision`, `howto` or `person`) and says why each fits or not. For a field that points at other notes it offers the core relations (`supersedes`, `depends_on`, `applies_to`, `part_of`) first. Only if none fits does it draft `types/<name>.yaml` and its body template, and it writes them after you approve. In your personal brain it commits them; in a shared brain the type goes to the team through `contribute`. A brain on schema 1 is offered an upgrade first.

Use it when you keep writing the same kind of note (recipes, meeting notes, books), or when `contribute` reports that the target brain lacks your note's type.

> "I want to keep recipes as notes, with cuisine and cooking time."

### Reviewer agents

The agents report and never edit: the skill that called them, or you, decides what to change.

| Agent | What it does | Use it when |
| --- | --- | --- |
| `people-policy-reviewer` | Lists every passage about a person that isn't a responsibility, decision or outcome, as `FLAG <path>:<line> — "<words>" — <reason>`, or `NO FLAGS` | Before a change reaches a shared brain whose `policies.people` is `accountability`. `contribute` runs it for you; ask for it directly to check existing notes |
| `consistency-reviewer` | Finds notes in one brain that contradict each other (and names the newer one) or say the same thing twice, and relations the two notes don't support, as `CONTRADICTION …`, `DUPLICATE …` or `RELATION …` lines, or `NOTHING FOUND` | Before adding a note to a brain, or to tidy up a brain or one topic in it |

"Maria decided to drop the S3 cache; build times fell 30%" passes the people policy; "Maria is slow with reviews" is flagged. You fix a flagged passage together with your agent, or override it with a reason that goes into the pull request description.

> "Check brain-team-platform for contradictions about CI runners." · "Does areas/onboarding/ in brain-team-platform describe people in a way the policy allows?"

### Your own skills and agents

Put your own skills in `.local/skills/<name>/SKILL.md` and agents in `.local/agents/<name>.md`; they are installed for both clients next to the core ones. One with the same name as a core skill or agent replaces it, and `brain-mesh upgrade` shows you the diff when the core one changes.

## Commands

Every command takes `--json` and then prints exactly one JSON envelope on stdout.

`mount`, `unmount`, `brain new`, `brain publish`, `registry use`, `registry new` (inside a workspace) and `upgrade` commit `mesh.yaml` and `.gitignore`. They refuse with `E_WORKSPACE_DIRTY` while you have your own uncommitted edits in either file; brain-mesh's own block in `.gitignore` doesn't count.

| Command | Does |
| --- | --- |
| `brain-mesh version` | Print the version |
| `brain-mesh init [--name <repo>] [--remote <url>] [--registry <url>]` | Create a workspace in the current empty folder: personal brain, `AGENTS.md`, skills, git with a pre-commit hook. Without `--remote` it creates a private GitHub repo (`ai-workspace` by default) through `gh` and pushes to it. `--registry` records your company's brain registry in `mesh.yaml` from the first commit; in a clone it is a usage error, use `registry use` |
| `brain-mesh init` (in a clone) | Restore a workspace you cloned with `git clone`: render the managed files, set the pre-commit hook, clone every mounted brain. Refuses with `E_PIN_MISMATCH` when `mesh.yaml` pins another version, and names that version |
| `brain-mesh mount <id-or-url> [--mode read\|contribute]` | Clone a shared brain into `brains/<id>/` (the id is the repo name), record it in `mesh.yaml`, commit and push the workspace. An id is looked up in the registry (`E_NO_REGISTRY` without one, `E_NOT_REGISTERED` when it isn't listed); a local brain in the current folder is written `./brain-x`. Default mode `read`; `contribute` first checks you can push to it on GitHub. Afterwards lists the brains it links to that you haven't mounted, with their registry URLs (`data.linked`), so you can mount them read-only; a registry it can't read only warns `W_LINKED_UNRESOLVED` |
| `brain-mesh mounts` | List the personal brain and every mount: mode, url, whether it is published and cloned, its description |
| `brain-mesh unmount <id> [--force]` | Remove a mount from `mesh.yaml`, commit and push, then delete `brains/<id>/`. Refuses while the clone has uncommitted, untracked, stashed or unpushed work, or the brain is unpublished, unless `--force` |
| `brain-mesh upgrade [--to <version>] [--dry-run] [--accept <path>...]` | Move the workspace to the installed version: install the new one first (`npm install -g brain-mesh-ai-workspace@<new>`). It bumps the pin in `mesh.yaml` and re-renders the managed files. `.local/`, `tools/` and your other files stay untouched, and so do your notes. `brains/personal/` gets its schema upgrade in a second commit: a type collision stops the command first, and uncommitted changes in the personal brain (outside `inbox/` and `daily/`) skip that step with `W_BRAIN_UPGRADE_SKIPPED`. If that step fails, it is undone and the workspace upgrade is still pushed. Shared brains are left alone. Hand edits to managed files are replaced and shown as a diff, and so is a change to a core skill or agent you override in `.local/`. Template files you edited (`.gitattributes`, `brains/.obsidian/app.json`) are kept unless you pass `--accept <path>`; for `app.json`, accepting adds the new settings and keeps yours. Commits `mesh.yaml`, `AGENTS.md`, `.gitignore` and those template files, then pushes; if that commit fails, fix the problem and run `upgrade` again. `--dry-run` shows everything, including a skipped personal brain, and changes nothing. `--to <version>` only confirms the version you meant: it refuses unless it is the installed one. A `.mesh/render.json` written by a newer brain-mesh is refused with `E_DOWNGRADE` |
| `brain-mesh brain upgrade <id> [--to <schema>] [--dry-run]` | Move a shared brain you can contribute to to a newer schema: check type extensions for collisions, bump `schema`, seed `types/`, regenerate. A published brain gets a pull request, an unpublished one a direct commit on `main` (another branch is refused before anything is written); while an upgrade pull request is open, a rerun names it instead of opening another. A published brain's upgrade warns with `W_CORE_NOT_LATEST` when this version is newer than npm `latest`, which the brain's CI installs: merge the pull request only once this version is on `latest`. `doctor` points to it as an `info` finding |
| `brain-mesh sync` | Pull and push the workspace, then clone missing mounts and fast-forward the rest. A mount with local changes, local commits, another branch or a broken remote is left alone with a warning; the others still sync |
| `brain-mesh brain new <url-or-id> --description <text> [--owner <owner>] [--name <title>]` | Create a shared brain and mount it to contribute. With the URL of an empty repo it pushes the brain there; with an id it stays local until `brain publish`. Owner defaults to you. If a later step fails after the push, the error says to `mount` the URL to get the brain back |
| `brain-mesh brain publish <id> <git-url>` | Push a local brain to an empty repo whose name is the brain id, and record its url |
| `brain-mesh registry new <git-url>` | Set up an empty repo as a brain registry: `registry.yaml`, `brains/`, a README and a workflow that checks entries and merges plain additions. When you are an admin of the repo it also allows auto-merge, deletes branches on merge and adds a ruleset (pull request only, status check `check`, no force-push or deletion); for each setting it could not change (you aren't an admin, or GitHub Free has no rulesets or auto-merge on private repos) it warns `W_REGISTRY_SETTINGS_SKIPPED` with the reason and the step to take by hand. Run in a workspace, it then does `registry use` |
| `brain-mesh registry use <url>` | Record the registry in `mesh.yaml` after checking that the URL holds a `registry.yaml`, then commit and push the workspace |
| `brain-mesh registry list [words...]` | List the registered brains, one line each: id, name, description and your mount mode. Words keep the brains whose id, name, description, topics or `out_of_scope` text contain every one of them. Reads a cached clone in `.mesh/registry/`; when the fetch fails it uses the copy and warns `W_REGISTRY_STALE` |
| `brain-mesh registry check [--base <ref>]` | Run in a registry repo, by its CI: validate every entry and the layout (`E_REGISTRY_INVALID`), and with `--base` say whether the change is a plain addition of one brain, which merges on its own |
| `brain-mesh register <id> [--update]` | Open a pull request that adds a mounted, published brain to the registry, with the entry copied from its `brain.yaml`. Needs maintain or admin rights on the brain's repo (`E_NOT_MAINTAINER`) and an id that is free (`E_ID_TAKEN`). `--update` changes an entry that is already there; that pull request waits for a person |
| `brain-mesh commit [brain] -m <message> [--body <text>] [--dry-run]` | Commit a brain's changes by its route. Personal (the default): commit only `brains/personal/` (other changes stay staged as they were), pull with rebase and push, and report how many commits went out (`pushedCommits`). If the commit fails, what you had staged is put back exactly. A published shared brain mounted `contribute`: check it with `doctor`, branch `mesh/<user>/<slug>` from fresh `origin/<default>`, push and open a pull request (title: the message's first line; description: `--body`, else the rest of the message), then return the clone to its default branch. Commits you made in the clone yourself go into the pull request as they are, with no extra commit. An unpublished shared brain: a direct commit on `main`, not pushed (another branch is refused, because `brain publish` pushes `main`). A `read` mount: refused. `--dry-run` runs the offline checks and lists the files and the branch it would use |
| `brain-mesh search <query...> [--brain <ids>] [--limit <n>]` | Find notes containing every word of the query; title and summary hits rank first. In each of the two groups, superseded notes (another note `supersedes` them) come after current ones. Every hit carries `superseded_by`: the paths of the notes that supersede it directly, empty when it is current; the text output ends such a line with `(superseded by <path>)`. Only notes of a brain on schema 3 supersede, and notes that supersede each other in a circle are all superseded. `--brain` takes comma-separated brain ids and limits where hits are found; a successor in any other loaded brain still counts. Default limit 20. A warning says when the answer may be incomplete: `W_RELATIONS_UNREAD` (there are hits, and a brain has `supersedes` entries that couldn't be read or that don't count before schema 3, or no valid `brain.yaml`), `W_MESH_INVALID` (`mesh.yaml` is invalid, so only the personal brain was read) or `W_BRAIN_MISSING` (a mount isn't cloned; for one outside `--brain` only when there are hits, as its notes may supersede them) |
| `brain-mesh related <note-path> [--rel <name>] [--depth <n>] [--brain <ids>]` | List a note's relations, its backlinks and its links in the text. The path is from the current folder or the workspace root. `--rel` keeps one relation (`link` for links in the text; an unknown name is `E_USAGE`). `--depth` follows up to 3 hops, default 1; `more` names the notes to run it on again when there is more after the last hop. `--brain` takes comma-separated brain ids and limits the brains the walk goes through; the note itself may be in any. A target in a brain that isn't mounted is marked `unmounted`. Relations need a brain on schema 3; older brains give the links in the text, and on schema 2 their `link` fields. Links in the text are read from the notes `search` reads, without generated lists. Broken links are left to `doctor`. A warning says when the answer may be incomplete: `W_RELATIONS_UNREAD` (a brain has relations that couldn't be read), `W_MESH_INVALID` (`mesh.yaml` is invalid, so only the personal brain was read) or `W_BRAIN_MISSING` (a mount isn't cloned). A path that is no note fails with `E_NOTE_NOT_FOUND` |
| `brain-mesh doctor [brain] [--fix] [--offline]`<br>`brain-mesh doctor --ci` | Check every brain, or one brain, in the workspace; exits 1 when it finds an error. `--fix` regenerates out-of-date generated content (`links_to`, MOC lists, `CODEOWNERS`, the generated part of `AGENTS.md`, a missing `CLAUDE.md`, the CI workflow). A `links_to` it can't rewrite without changing the rest of `brain.yaml` is reported as `generated-block-invalid` instead of written. It also repairs a relation or `link` field whose target moved, when exactly one note in the target brain has its file name. It leaves the field alone when another brain in the workspace has a file at the old path, because the note was probably copied from there. It changes only that path, never a body link and never a note in a brain you only read, and shows the old and new path. An existing file is replaced as a whole, never written in place, so a crash can't leave a note cut short; one that can't be written, for example because another program keeps it locked, stays as it was and gives the warning `W_WRITE_FAILED`. `--offline` skips the checks that need GitHub (owners, push rights). Findings are errors, warnings or info; only errors change the exit code. `--ci` checks the brain repo in the current folder without a workspace, for a brain's CI: the brain id is the folder name, it takes no brain and no `--fix` (`E_USAGE`), it fails with `E_NOT_A_BRAIN` without a `brain.yaml`, it skips the owner and push-rights checks (`W_NETWORK_SKIPPED`), and paths are relative to the repo. Finding codes: [docs/doctor-checks.md](docs/doctor-checks.md) |

## Development

Requires Node 22.12 or newer.

| Command | Does |
| --- | --- |
| `npm run build` | Compile `src/` to `dist/` |
| `npm run typecheck` | Type-check sources and tests |
| `npm test` | Run unit and end-to-end tests |
| `npm run test:unit` | Unit tests only |
| `npm run test:e2e` | Pack the package and run it through `npx` |
| `npm run scenarios -- <version>` | Run the release scenarios against a published version (Windows, uses your `gh` and Claude Code; see [docs/scenarios.md](docs/scenarios.md)) |

To try a local build as the `brain-mesh` command, run `npm run build` and `npm link`; `npm install -g brain-mesh-ai-workspace` goes back to the published one.

## License

brain-mesh is free software under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only). You can use, study, modify and share it freely, including commercially, under the AGPL's conditions: if you offer brain-mesh or a modified version as a network service, you must release your corresponding source code.

Versions published before 2026-12-25 remain available under Apache 2.0.

Need a commercial license without the AGPL's source-sharing obligations? [Open an issue](https://github.com/wildfeuer-labs/brain-mesh/issues) or contact [@rwifire](https://github.com/rwifire) to discuss terms.
