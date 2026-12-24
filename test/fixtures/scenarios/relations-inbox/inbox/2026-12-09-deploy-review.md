# Deploy review 2026-12-09

[00:00] Anna: One topic today, Argo CD.
[00:01] Ben: Its web login broke twice this month, and we only use it to sync. Flux does the same without a server to look after.
[00:03] Carla: And the config repo stays as it is?
[00:03] Ben: Yes, only the tool that reads it changes.
[00:05] Anna: Then it's decided: Flux replaces Argo CD for all environments from 15 December. Ben does the switch.
[00:07] Carla: Do we still need the Argo dashboards for the audit?
[00:07] Anna: Open question. I'll ask the auditors.
