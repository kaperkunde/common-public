---
"@kaperkunde/agent-sessions": patch
---

Adds the `compact.instructions` capability: `compact_session` takes
`instructions` only from a provider whose compaction does
(`compaction.instructions`, true unless false). The `priority` values are
spelled out (later queues, next steers, now interrupts and goes on), and the
self-hosted profile matches what opencode serves.
