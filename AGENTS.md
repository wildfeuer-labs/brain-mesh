# brain-mesh: instructions for agents and contributors

brain-mesh is the core package `brain-mesh-ai-workspace`: the `brain-mesh` CLI, templates, skills and agents. Start from [docs/spec.md](docs/spec.md), [GLOSSARY.md](GLOSSARY.md) and the [ADRs](docs/adr/). The build order is in [docs/plan/](docs/plan/).

## Contribution workflow

Every change reaches `main` through a pull request. Nobody commits or pushes to `main` directly, not even for a typo or a version bump.

1. **Branch from fresh `main`.** `git switch main`, `git pull`, then `git switch -c <branch>`. Name the branch after the work:
   - `chunk-NN-<slug>` for a chunk of the [breakdown](docs/plan/v1-breakdown.md), e.g. `chunk-16-registry`;
   - `fix/<slug>`, `docs/<slug>` or `chore/<slug>` for anything else.
2. **Commit on the branch.** Use small commits with a conventional prefix (`feat:`, `fix:`, `docs:`, `chore:`, `test:`) and a subject that says what changed. Never commit secrets or `.claude/settings.local.json`.
3. **Check before pushing.** `npm run typecheck` and `npx vitest run` are green. Files keep LF endings (`.gitattributes`); a small edit must not show as a whole-file rewrite in `git diff --stat`.
4. **Check the README before opening the pull request.** Read [README.md](README.md) against your change. A new or changed command, flag, error code or behaviour updates the *Commands* table. A new capability users would care about also updates *Why brain-mesh*: its feature list and the benefit it gives. Fix any part the change makes wrong or unclear, and commit it on the branch. Say in the PR description that you checked, even when nothing needed to change.
5. **Push and open a pull request against `main`.** `git push -u origin <branch>`, then `gh pr create --base main`. The description says what changed and why, links the plan or breakdown items it closes, and lists any manual checks (scenarios) still open.
6. **Merge when CI is green and Ramon has approved.** CI runs on Windows and Linux with Node 22 and 24. Agents never merge a pull request on their own and never enable auto-merge.
7. **Clean up.** After the merge, delete the branch on GitHub and locally, and `git pull` on `main`.

Never force-push to `main`. Force-push a feature branch only when you are its only user and the PR has no review yet.

## Licensing

brain-mesh is licensed under AGPL-3.0-only (see [LICENSE](LICENSE)). By contributing, you agree that your contributions are licensed under the same terms. Commercial licensing is handled by the copyright holder, Ramon Wildfeuer.

## Releases

A release is a pull request too. The `chore: <version>` commit goes on a branch and is merged like any other change; then the package is published from the merged `main`, following [docs/releasing.md](docs/releasing.md). Publishing to npm is Ramon's step.
