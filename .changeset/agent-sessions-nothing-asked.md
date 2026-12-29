---
"@kaperkunde/agent-sessions": patch
---

`start_session` accepts `connectors: false` and an empty `extra_repos` from
providers without them, as rule 6 says (they were refused as unknown
arguments). An environment id may start with a digit. The `codex_cloud`
profile has `signin`.
