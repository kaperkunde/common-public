---
"@kaperkunde/agent-sessions": minor
---

`DEFAULT_LIMITS.task_chars` and `DEFAULT_LIMITS.message_chars` are 64,000
characters instead of 20,000, so `start_session` and `send_message` take longer
texts, and `provider_info` says so. A provider that sets `limits` keeps what it
set. One that does not has the higher limits with this version: if it hands the
text on in a way that takes less (a request body under 200,000 bytes, or a
command line argument, at most 128 KiB on Linux), set `limits.task_chars` and
`limits.message_chars` lower.
