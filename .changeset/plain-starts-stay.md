---
"@kaperkunde/ai": patch
"@kaperkunde/hasura": patch
---

Drop two initial values that were always overwritten, in the fake LLM server and in `createServerWatch`, as ESLint 10 asks. No change in behaviour.
