---
"@kaperkunde/agent-sessions": minor
---

`delete_session`, a new optional operation (capability `delete`, tier
destructive): deletes a session for good at its host, over MCP, HTTP
(`DELETE /sessions/{session_id}`) and ACP (`_gg.pcp/sessions/delete`). It
answers `{ deleted: true, already }`, where `already` says that it was gone
before, or `{ deleted: false, reason }` with nothing changed: `running` while
the session is at work (interrupt it first), `not_supported` when the host will
not delete it. Archiving is never reported as deleted.

A backend has it with the new optional member `deletion.delete`; without it
nothing changes. No profile in `PROVIDERS` has it yet, so `describeProfile`
keeps passing: a provider's entry gets it together with its implementation.
`fakeHarness()` has the capability. A harness of your own may stage a refusing
host with the new optional `refusesDeletion`.

`provider_info` of a provider with it lists `delete`, which a client that checks
the answer against an older version's `ProviderInfoSchema` does not know: update
the clients first.
