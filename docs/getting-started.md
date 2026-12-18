# Getting started

This guide takes you from nothing to a working brain-mesh workspace: a personal brain, your team's shared brain mounted, and Claude Code or GitHub Copilot answering from both. Terms are explained in the [glossary](../GLOSSARY.md).

## 1. What you need

- **Node 22.12 or newer.** Check with `node --version`.
- **git**, with your name and email set:
  ```
  git config --global user.name "Your Name"
  git config --global user.email you@example.com
  ```
- **The GitHub CLI (`gh`), logged in with the `workflow` scope.** Run `gh auth login -s workflow` once; with the default scopes (`repo`, `read:org`) plus `workflow`, brain-mesh needs nothing more. Already logged in? Add the scope with `gh auth refresh -h github.com -s workflow`. A shared brain carries a GitHub Actions workflow, and GitHub refuses a push that adds or changes one when the token lacks `workflow`.
- **Claude Code or VS Code with GitHub Copilot.**
- **Obsidian** (optional), to read and browse the brains.

Then install the `brain-mesh` command:

```
npm install -g brain-mesh-ai-workspace
```

Check it with `brain-mesh --version`.

**Windows PowerShell:** if PowerShell refuses to run `brain-mesh` because scripts are disabled, type `brain-mesh.cmd` instead. PowerShell's execution policy often blocks the `.ps1` launchers npm installs, and the `.cmd` ones always work. The same goes for `npx`: write `npx.cmd`.

## 2. Create your workspace

In a new, empty folder:

```
brain-mesh init
```

This creates a private repo `ai-workspace` on your GitHub account, sets up the workspace with your personal brain in `brains/personal/`, and pushes it. Use `--name <repo>` to pick another repo name.

If your organisation blocks repos in your own namespace, `init` says so. Create an empty repo where you can, and pass it with `--remote <url>`.

`mesh.yaml` now pins the brain-mesh version: the one you installed. Keep the installed `brain-mesh` on that version. Commands that change the workspace refuse with `E_PIN_MISMATCH` when it differs, and `npm install -g brain-mesh-ai-workspace@<pinned version>` puts it back.

Your agent doesn't use the installed command. Its skills run exactly the pinned version through `npx -y brain-mesh-ai-workspace@<pinned version> …`, so installing another version never changes what the agent runs.

## 3. Open it

- **Obsidian:** open `brains/` as a vault.
- **Claude Code:** start it in the workspace folder.
- **VS Code:** open the workspace folder and use Copilot Chat in agent mode.

## 4. Let your agent run brain-mesh without asking

Agents call the CLI often, about once per step, always through the pinned `npx` form. Approve brain-mesh once, and only brain-mesh: every rule below includes the `@` after the package name, so no other package matches.

**Claude Code:** add this to `.claude/settings.json` in the workspace (create the file if it doesn't exist; it's yours and brain-mesh never touches it):

```json
{
  "permissions": {
    "allow": [
      "Bash(npx -y brain-mesh-ai-workspace@*)",
      "PowerShell(npx -y brain-mesh-ai-workspace@*)",
      "PowerShell(npx.cmd -y brain-mesh-ai-workspace@*)"
    ]
  }
}
```

Claude Code applies these rules only in a folder you trust. If you haven't yet, start `claude` in the workspace once and accept the trust dialog. Until then, every brain-mesh call asks for approval, and in `claude -p` it is refused.

**VS Code (Copilot):** add this to `.vscode/settings.json` in the workspace:

```json
{
  "chat.tools.terminal.autoApprove": {
    "/^npx(\\.cmd)? -y brain-mesh-ai-workspace@/": true
  }
}
```

## 5. First steps

Ask your agent in plain words. For example:

- **Capture:** "Capture this: try Renovate's grouped updates for the platform repos."
- **Ingest:** paste meeting notes or a transcript into `brains/personal/inbox/`, then ask "Ingest the inbox." The agent proposes where each piece goes and waits for your approval.
- **Ask:** "How long do runner cache layers live, and why?" The answer cites the notes it used.

Every change to your personal brain is committed and pushed for you.

## 6. Join your team's brain

Your team's brain is its own git repo. Mount it to contribute:

```
brain-mesh mount <git url> --mode contribute
```

Or ask your agent: "Mount <git url> to contribute." Use `--mode read` for a brain you only read.

After a mount, brain-mesh lists the brains that brain links to and you haven't mounted, for example:

```
brain-platform links to brains you haven't mounted: brain-handbook (Company handbook). Mount with: brain-mesh mount brain-handbook
```

Your agent offers to mount them read-only too. A brain it doesn't find in a registry is named, and you can mount it by git URL.

Changes to a shared brain go through a pull request. When the agent has written something there, it checks it, and opens the PR after you approve. A reviewer agent flags passages that judge people, and you fix those before the PR is opened. Your team reviews and merges the PR on GitHub.

`brain-mesh sync` pulls your workspace and every mounted brain.

## 7. For team leads: create the team brain

Create an empty repo named after the brain (for example `brain-platform`), then:

```
brain-mesh brain new <git url of the empty repo> --description "What this brain knows, one sentence" --owner @your-org/your-team
```

This pushes the brain template to the repo and mounts it to contribute. Teammates mount it with the URL.

### CI check for the brain

A shared brain on schema 2 or later has the workflow `.github/workflows/brain-mesh.yml`. It runs `brain-mesh doctor --ci` on every pull request, using the latest published brain-mesh release. The file arrives with `brain new`, with `brain upgrade` from schema 1, or with the next `doctor --fix`.

To make the check count, require the `doctor` check of the brain-mesh workflow as a status check on `main` (GitHub: Settings, Branches). It appears in the list of checks only after its first run, so open a pull request first. The check runs the same rules as `doctor`, without a workspace. Owner and push-rights checks run on contributors' machines, not in CI.

## 8. A second machine

Clone your workspace repo, install the version pinned in its `mesh.yaml`, then restore the workspace in the clone:

```
git clone <your workspace repo url>
cd ai-workspace        # or your repo's name
npm install -g brain-mesh-ai-workspace@<pinned version>
brain-mesh init
```

`init` re-renders the agent files, turns on the pre-commit hook and clones every mounted brain.

## 9. Upgrading

Install the new version, then see what the upgrade changes:

```
npm install -g brain-mesh-ai-workspace@<new version>
brain-mesh upgrade --dry-run
```

Then run `brain-mesh upgrade` without `--dry-run`. It bumps the pin, re-renders the managed files, and commits and pushes. Your notes, `.local/` and `tools/` are never touched; the personal brain gets its schema upgrade in a second commit. If you edited `.gitattributes` or `brains/.obsidian/app.json`, yours are kept; pass `--accept <path>` to take the new one. Or ask your agent: "Upgrade brain-mesh to <new version>."

On your other machines, run `brain-mesh sync` with the version they have (it pulls the upgrade and warns `W_PIN_CHANGED`), then install the new version and run `brain-mesh init`.

## 10. Setting up a registry

A registry lists your company's shared brains, so people mount them by id and your agents can point to a brain that might answer a question. One person sets it up once.

1. **Create an empty repo** in your organisation, for example `brain-registry`.
2. **Set it up:**
   ```
   brain-mesh registry new <git url of the empty repo>
   ```
   This pushes `registry.yaml`, a README and the workflow `.github/workflows/registry.yml`. The workflow runs brain-mesh at the version that ran `registry new`. If you are an admin of the repo, the command also allows auto-merge, deletes branches on merge and adds a ruleset on the default branch: changes only through a pull request (0 approvals), the `check` job required, no force-push and no deletion. Run inside a workspace, it then uses the registry there too.
3. **Give the people who register write access** to the registry repo. A registration is a branch and a pull request in it, not a fork.
4. **If a setting could not be changed**, `registry new` warns `W_REGISTRY_SETTINGS_SKIPPED`. The warning names the settings it did change, the reason for each one it didn't, and the steps left. In `--json`, `settings` is `applied`, `partial` or `skipped`, and `applied` and `skipped` list the settings by name. The usual reasons:
   - **You aren't an admin.** Ask an admin to make the changes in the repo's settings: allow auto-merge, delete branches on merge, and add a ruleset on the default branch that requires a pull request (0 approvals) and the status check `check`, and blocks force-push and deletion.
   - **The repo is private and your organisation is on GitHub Free.** GitHub offers rulesets and auto-merge for private repos only on a paid plan. Make the registry repo public, or upgrade the plan, then make the remaining changes by hand. The registry still works without them, but it isn't protected: plain additions still merge, because the workflow merges them directly and deletes the branch itself, and nothing stops someone with write access from pushing to the default branch.

A pull request that only adds one new `brains/<id>.yaml` and passes `brain-mesh registry check` is merged by the workflow. Every other change (an edit, a removal, several files) waits for a person.

The automatic merge is a convenience, not a security boundary: a pull request can also edit the workflow itself. The ruleset is what protects the registry. If you need a hard boundary, require reviews and add code owners for `.github/` as well as `brains/`, as below.

**Tighten it** in GitHub, without changing brain-mesh:

- Require reviews: raise the approvals in the ruleset. Additions then merge once approved.
- Review additions by owners: add a `CODEOWNERS` file that covers `.github/` and `brains/`, and turn on *Require review from Code Owners* in the ruleset, with at least one approval. A `CODEOWNERS` file alone requires nothing.
- Turn auto-merge off: delete the `merge` job from `.github/workflows/registry.yml`, and also require reviews, since a pull request could add the job back.

**Bump the pin.** The workflow runs a fixed brain-mesh version. To move to another one, edit the version in `.github/workflows/registry.yml` and open a pull request. There is no command for it.

Then:

- **Everyone who should find brains** runs `brain-mesh registry use <registry url>` in their workspace, or `brain-mesh init --registry <registry url>` for a new one. After that, `brain-mesh registry list` shows the brains and `brain-mesh mount <id>` mounts one. Your agent can also offer a registered brain when nothing you mounted answers a question.
- **Each brain's maintainer** mounts their brain and runs `brain-mesh register <id>`. It needs maintain or admin rights on the brain's repo, and opens the pull request. `register <id> --update` changes an entry that is already there.

## 11. When something goes wrong

| You see | Do this |
| --- | --- |
| `E_PIN_MISMATCH` | The installed `brain-mesh` isn't the version the workspace pins. Run `npm install -g brain-mesh-ai-workspace@<pinned version>`, then the command again. (The message names the `npx` form of the command; that works too.) |
| `W_PIN_CHANGED` after `sync` | Another machine upgraded. Run `npm install -g brain-mesh-ai-workspace@<the new pin>`, then `brain-mesh init`. |
| `E_WORKSPACE_DIRTY` | You have uncommitted edits in `mesh.yaml` or `.gitignore`, and the command would commit them. Commit or discard them, then run it again. |
| `brain-mesh` isn't found after installing | npm's global folder isn't on your `PATH`: `npm prefix -g` shows where it is. Opening a new terminal often fixes it. |
| `E_GH_AUTH`, "gh is not logged in" | Run `gh auth login`. |
| `E_GH_MISSING` | Install the GitHub CLI and log in. |
| `E_GIT`, "the token lacks the workflow scope" | Run `gh auth refresh -h github.com -s workflow`, then the command again. A push that adds or changes `.github/workflows/brain-mesh.yml` needs that scope. |
| `init` can't create the repo | Your organisation may block repos in your namespace: create an empty repo elsewhere and use `--remote <url>`. |
| `W_NPX_WARM_FAILED` | Harmless: the first agent call takes a few seconds longer. |
| `E_NO_REGISTRY` | The workspace has no registry. Run `brain-mesh registry use <url>`. |
| `E_NOT_REGISTERED` | The id isn't in the registry. Check it with `brain-mesh registry list`, or ask the brain's maintainer to run `brain-mesh register <id>`. |
| `E_NOT_A_REGISTRY` | The URL has no valid `registry.yaml`. Check the URL, or set the repo up with `brain-mesh registry new <url>`. |
| `W_REGISTRY_ENTRY_INVALID` | One file in the registry's `brains/` is malformed and was left out of the list. Ask whoever maintains the registry to fix it; `brain-mesh registry check` run in the registry repo names the problem. |
| `W_REGISTRY_STALE` | The registry couldn't be fetched, so the last copy was used. Check your network and `gh` login. |
| `doctor` errors | Run `brain-mesh doctor --fix`, then fix what's left by hand; the codes are in [doctor-checks.md](doctor-checks.md). |

Every command takes `--json` and has `--help`. The full command list is in the [README](../README.md#commands).
