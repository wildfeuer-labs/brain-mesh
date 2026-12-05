# Brain registry

This repo lists shared brains so people can find and mount them with brain-mesh. Each brain has one file, `brains/<id>.yaml`; `registry.yaml` marks the repo as a registry.

## Register a brain

From a brain-mesh workspace that has this registry set (`brain-mesh registry use <url>`), run:

```
brain-mesh register <id>
```

It opens a pull request that adds `brains/<id>.yaml`.

## What merges on its own

A pull request that only adds one new `brains/<id>.yaml` and passes `brain-mesh registry check` is merged by the `merge` job of `.github/workflows/registry.yml`. Every other change (an edit, a removal, several files) waits for a person to review and merge it.

## Tighten it

- Require reviews: raise the approvals of the pull request rule in the repo's ruleset.
- Review additions by owners: add a CODEOWNERS file that covers `brains/`, and turn on "Require review from Code Owners" in the ruleset, with at least one approval.
- Turn auto-merge off for good: delete the `merge` job from `.github/workflows/registry.yml`.

## Update the pinned version

The workflow runs `brain-mesh-ai-workspace@{{pin}}`. To move to another version, edit that version in `.github/workflows/registry.yml` by hand and open a pull request.
