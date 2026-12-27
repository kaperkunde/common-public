---
"@kaperkunde/ai": minor
---

An agent engine, and what it needs from a model call. All additions: with none
of the new options set, a call sends the same bytes as 0.2.2.

- `@kaperkunde/ai/agents`: long-lived, append-only threads over ports, with a
  tool loop, forks, a feed, compaction and a yes-or-no validator. It needs no SDK
  or provider.
- `@kaperkunde/ai/tools`: `toModelTools`, `toAgentTools` and `modelPort`, over
  `@kaperkunde/mcp` (a new optional peer).
- `runModel` takes `cache`, `cacheTtl`, `singleStep` and several instruction
  blocks.
- `withoutReasoning` and `askOneShot`.
- `memoryStore` and `scriptedModel` from `./testing`.
