# Releasing

How a brain-mesh version goes to npm. Spec 10: the CLI is tested automatically; skills and agents are checked by hand on Claude Code before each release, and smoke-tested on Copilot.

1. **Version.** `npm version <version> --no-git-tag-version`, which updates `package.json` and `package-lock.json`. Commit as `chore: <version>`.
2. **Automated tests.** `npm run typecheck`, `npm test` (unit and e2e) and the CI run on Windows and Linux are all green.
3. **Publish.**
   - An alpha: `npm publish --tag next`. `latest` stays where it is.
   - A release: `npm publish`, which moves `latest`.
4. **Scenario checks.** Run `npm run scenarios -- <version>` on Windows, with the published version. It runs the automatable scenarios on Claude Code and prints the by-hand list at the end: C1–C3 on VS Code Copilot, M3 with Obsidian, and Auto-approve. Do those by hand from [scenarios.md](scenarios.md#by-hand). See [scenarios.md](scenarios.md#the-scenario-runner) for the flags, the verdicts and what a partial means.

   A scenario that fails is fixed with a test written first and released as the next version.
5. **Record.** Edit the draft rows the runner appended to the [run log](scenarios.md#run-log), add the by-hand rows, and commit. Each row has the date, version, scenario, pass, partial or fail, and what you saw. Findings about the clients go in the research note.

Old versions that must not be used get `npm deprecate brain-mesh-ai-workspace@<version> "<why>"`.
