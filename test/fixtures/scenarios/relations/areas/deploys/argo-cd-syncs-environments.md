---
type: decision
summary: Argo CD syncs every environment from the config repo, and nobody pushes to a cluster
updated: 2026-11-25
supersedes: [staging-deploys-from-ci.md]
---
# Argo CD syncs every environment

Decided on 2026-11-25.

- Argo CD applies what the `config` repo says, within three minutes of a merge there.
- Why: the pipeline held cluster admin credentials.
