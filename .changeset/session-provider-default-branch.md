---
"@kaperkunde/agent-sessions": patch
---

Allow a session provider to resolve an omitted repository branch instead of receiving an implicit main. Explicitly requested branches remain unchanged; providers that do not opt in keep the existing main default.
