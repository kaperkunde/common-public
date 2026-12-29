---
"@kaperkunde/ai": patch
---

`createFakeLlm` from `./testing` sends `connection: close` with every answer: replies, streams, errors and the model list. Each request gets a connection of its own, so a test that blocks the thread needs no retry around `fetch`. The options and the scripted behaviour stay as they are.
