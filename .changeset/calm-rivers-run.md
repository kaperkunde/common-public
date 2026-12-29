---
"@kaperkunde/agent-sessions": minor
---

`background_work`, a new optional operation (capability `background`): moves
what a session waits on, such as a long command or a subagent, to the
background, as Ctrl+B does in a terminal. It keeps running, and the session
goes on with its turn, so a message sent to it is read sooner. A backend has it
with the new optional member `background.move`, which answers
`{ acknowledged, moved }`.

The profiles of `claude_code_cloud` and `self_hosted` now have `background`, so
`describeProfile` fails for a provider of those until it implements it.
