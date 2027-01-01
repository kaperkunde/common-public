---
"@kaperkunde/config": patch
---

`kk-service-release` no longer fails when the registry is slow to show a tag it has just moved: a lookup that still gives another digest is repeated within the same 30 seconds as one that answers "not found", and then fails as before.
