---
"@kaperkunde/agent-sessions": minor
---

Sessions that a usage limit stopped can go on by themselves, by the same rules in
every provider. Both parts are optional, and a provider that uses neither needs no
change.

- `limited` has an optional `wakes_at`: the earliest time at which the provider
  makes the session go on. `get_session` answers `null` for a provider that leaves
  it out.
- `createWaker` decides when to go on: after the reset, one session at a time with a
  pause, not into a nearly full window of the plan, at most once per session and
  reset, and after a last look. `enabled: false` turns it off. The provider
  recognises its own limit message, and brings the store, the plan's usage, the look
  and the sending.
