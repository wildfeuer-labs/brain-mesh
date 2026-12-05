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

The automatic merge is a convenience, not a security boundary: a pull request can also edit the workflow itself. The ruleset on the default branch is what protects the registry. If you need a hard boundary, require reviews and add code owners for `.github/` as well as `brains/`, as below.

## Tighten it

- Require reviews: raise the approvals of the pull request rule in the repo's ruleset.
- Review additions by owners: add a CODEOWNERS file that covers `.github/` and `brains/`, and turn on "Require review from Code Owners" in the ruleset, with at least one approval.
- Turn auto-merge off: delete the `merge` job from `.github/workflows/registry.yml`, and also require reviews, since a pull request could add the job back.

## Update the pinned version

The workflow runs `brain-mesh-ai-workspace@{{pin}}`. To move to another version, edit that version in `.github/workflows/registry.yml` by hand and open a pull request.
