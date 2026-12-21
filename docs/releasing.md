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

## Promoting an alpha to `latest`

An alpha published with `--tag next` can become `latest` without a new publish. Do it only after its scenario checks (step 4): a plain `npx brain-mesh-ai-workspace` then gets the alpha, also for users who never opted into `next`.

1. Check the tags: `npm dist-tag ls brain-mesh-ai-workspace`. Note the version `latest` points to now, for a rollback.
2. Move `latest`: `npm dist-tag add brain-mesh-ai-workspace@<version> latest`.
3. Check again: `latest` and `next` both name `<version>`.

To roll back, point `latest` at the version from step 1 the same way. Record the promotion in the [run log](scenarios.md#run-log) with the scenario run it rests on, and say which scenarios were not run if it rests on a partial one.

Shared brains depend on `latest` too. Since chunk 18, a shared brain on schema 2 carries a workflow that installs `brain-mesh-ai-workspace@latest` and runs `doctor --ci` on every pull request:

- Rolling `latest` back to a version without `doctor --ci` (before 0.4.0) breaks CI on every such brain.
- While a release with chunk 18 is only on `next`, brains created or fixed with it get a workflow that `latest` can't run yet, so their pull requests fail until the promotion. Scenario [CI1](scenarios.md#ci1-the-brains-check-on-a-pull-request) runs right after the promotion.
- **A release with a new brain schema** (schema 3 arrives with chunk 20) must be on `latest` before any shared brain is upgraded to that schema. The workflow's `latest` reports `schema-unsupported` on a brain whose schema it doesn't know, so an upgrade merged earlier fails that brain's check on every pull request, and contributors on the older core get the same error locally. `brain upgrade` warns with `W_CORE_NOT_LATEST` when its own version is newer than `latest`. The order is: release, promote to `latest`, then upgrade shared brains. Never roll `latest` back past a schema that brains already use.

## Deprecating

Old versions that must not be used get `npm deprecate brain-mesh-ai-workspace@<version> "<why>"`.
