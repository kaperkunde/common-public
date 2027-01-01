---
"@kaperkunde/agent-sessions": patch
---

The self-hosted entry in `PROVIDERS` has `delete` and `optional_repo`, which its
backend serves, so that provider's `describeProfile` passes. The differences
table in the docs says so too, and its note no longer says that a session has only
one repository: `extra_repos` works there. Nothing else changes.
