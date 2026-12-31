---
"@kaperkunde/agent-sessions": patch
---

Say what a session's `branch` means: the branch it pushed or is set to push to,
never the one it started from, and null while none is known. `pending_note` also
says when a provider could not check whether the session pushed. Only
descriptions change, no fields or types. A provider that reports the start
branch there should answer null instead.
