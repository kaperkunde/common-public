---
"@kaperkunde/agent-sessions": minor
---

A provider can let `start_session` go without `repo` (capability
`optional_repo`). A backend has it with the new optional member
`optionalRepo: true`, and its `start` then gets an empty `repos` in
`StartSpec` when no repository was asked for. `branch` or `extra_repos`
without `repo` is refused. Without the member `repo` stays required, and
nothing changes. All three doors and the conformance suite know it.

The Codex cloud entry in `PROVIDERS` has the capability, so that provider's
`describeProfile` passes once its backend sets `optionalRepo: true`.
`fakeHarness()` has it too, so its `start_session` no longer requires `repo`.
