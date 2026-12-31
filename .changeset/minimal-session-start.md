---
"@kaperkunde/agent-sessions": minor
---

`start_session` takes `minimal` (capability `minimal`): a session with only the
built-in tools for code, shell and Git, so no MCP tools or connectors and none of
the owner's synced skills or plugins. The start's `note` says what the provider
could not leave out. A backend has it with the new optional member
`minimal: true`, and then gets `minimal: true` in `StartSpec`; without it only
`false` is accepted. `connectors: true` beside it is refused. Starts that do not
ask for it are unchanged.

No profile in `PROVIDERS` has it yet, so `describeProfile` keeps passing: a
provider's entry gets it together with its implementation. `fakeHarness()` has
the capability, and `starts()` for what `start` was given.
