---
"@kaperkunde/auth": patch
---

`mcpAuthPreset` no longer lets anonymous traffic keep a known client from reconnecting. Every client metadata document was fetched on one budget for the whole process, so a flood of made-up client ids could use it up and a stored client (Claude) was refused once its document was due for a re-check. Stored clients are now re-checked on their own origin's budget, and only clients that are not stored yet share the old one. When DNS lookups, which the whole process shares, leave no capacity for a re-check, a stored client is used as it is until an hour after its last check; so during a flood a changed or withdrawn metadata document can stay in use for up to an hour. Apps change nothing.
