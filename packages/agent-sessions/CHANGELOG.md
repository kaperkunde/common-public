# @kaperkunde/agent-sessions

## 0.8.0

### Minor Changes

- eb76787: Sessions that a usage limit stopped can go on by themselves, by the same rules in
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

## 0.7.0

### Minor Changes

- 91d4fd6: `provider_info` says whether a provider's environments hold repositories:
  `limits.environment_repos` is the most `repos` that `create_environment` takes, 10
  with `environments.repos` and 0 without. It is read from that member, so a backend
  sets nothing more. A client should go by it and not by whether `create_environment`
  has the argument, which is in every provider's schema now. In `ProviderInfoSchema`
  it is optional: a provider on an older version leaves it out.
- d331ba0: `create_environment` takes an optional `repos`: the GitHub repositories
  (`owner/name`, at most 10) that the environment holds, over MCP, HTTP and ACP. A
  backend opts in with the new optional member `environments.repos: true`, and its
  `create` then gets them as `repos` in `EnvironmentSpec`, left out when none was
  asked for. Without the member the argument takes only an empty list, and nothing
  else changes.

  The Codex cloud entry in `PROVIDERS` has `environments.create`. That provider's
  `describeProfile` passes with this version once its backend has
  `environments.create`, so take the two together.

## 0.6.1

### Patch Changes

- 78346d8: The self-hosted entry in `PROVIDERS` has `delete` and `optional_repo`, which its
  backend serves, so that provider's `describeProfile` passes. The differences
  table in the docs says so too, and its note no longer says that a session has only
  one repository: `extra_repos` works there. Nothing else changes.

## 0.6.0

### Minor Changes

- 1f44add: `delete_session`, a new optional operation (capability `delete`, tier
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

## 0.5.1

### Patch Changes

- 0405e45: The Codex cloud entry in `PROVIDERS` has `usage.plan` and `rename`, which its
  backend serves, so that provider's `describeProfile` passes. The differences
  table in the docs says so too. Nothing else changes.

## 0.5.0

### Minor Changes

- 1d56557: A provider can let `start_session` go without `repo` (capability
  `optional_repo`). A backend has it with the new optional member
  `optionalRepo: true`, and its `start` then gets an empty `repos` in
  `StartSpec` when no repository was asked for. `branch` or `extra_repos`
  without `repo` is refused. Without the member `repo` stays required, and
  nothing changes. All three doors and the conformance suite know it.

  The Codex cloud entry in `PROVIDERS` has the capability, so that provider's
  `describeProfile` passes once its backend sets `optionalRepo: true`.
  `fakeHarness()` has it too, so its `start_session` no longer requires `repo`.

## 0.4.0

### Minor Changes

- c14547e: `DEFAULT_LIMITS.task_chars` and `DEFAULT_LIMITS.message_chars` are 64,000
  characters instead of 20,000, so `start_session` and `send_message` take longer
  texts, and `provider_info` says so. A provider that sets `limits` keeps what it
  set. One that does not has the higher limits with this version: if it hands the
  text on in a way that takes less (a request body under 200,000 bytes, or a
  command line argument, at most 128 KiB on Linux), set `limits.task_chars` and
  `limits.message_chars` lower.

### Patch Changes

- 835e625: Say what a session's `branch` means: the branch it pushed or is set to push to,
  never the one it started from, and null while none is known. `pending_note` also
  says when a provider could not check whether the session pushed. Only
  descriptions change, no fields or types. A provider that reports the start
  branch there should answer null instead.

## 0.3.0

### Minor Changes

- df12d3b: `start_session` takes `minimal` (capability `minimal`): a session with only the
  built-in tools for code, shell and Git, so no MCP tools or connectors and none of
  the owner's synced skills or plugins. The start's `note` says what the provider
  could not leave out. A backend has it with the new optional member
  `minimal: true`, and then gets `minimal: true` in `StartSpec`; without it only
  `false` is accepted. `connectors: true` beside it is refused. Starts that do not
  ask for it are unchanged.

  No profile in `PROVIDERS` has it yet, so `describeProfile` keeps passing: a
  provider's entry gets it together with its implementation. `fakeHarness()` has
  the capability, and `starts()` for what `start` was given.

## 0.2.1

### Patch Changes

- 3cae374: Allow a session provider to resolve an omitted repository branch instead of receiving an implicit main. Explicitly requested branches remain unchanged; providers that do not opt in keep the existing main default.

## 0.2.0

### Minor Changes

- a315d8d: `background_work`, a new optional operation (capability `background`): moves
  what a session waits on, such as a long command or a subagent, to the
  background, as Ctrl+B does in a terminal. It keeps running, and the session
  goes on with its turn, so a message sent to it is read sooner. A backend has it
  with the new optional member `background.move`, which answers
  `{ acknowledged, moved }`.

  The profiles of `claude_code_cloud` and `self_hosted` now have `background`, so
  `describeProfile` fails for a provider of those until it implements it.

## 0.1.1

### Patch Changes

- cc2c01e: The docs and `PROVIDERS` no longer name a repository for the `claude_code_cloud`
  provider: its `source` reads "not published". The provider kind stays.

## 0.1.0

### Minor Changes

- df167d8: New package: the Agent Sessions protocol v0, an extension of ACP under the
  `gg.pcp` namespace for driving coding-agent sessions of any provider (Claude
  Code cloud, Codex cloud, self-hosted). It holds the spec
  (`docs/agent-sessions.md`), the HTTP API (`openapi.yaml`), the types and zod
  schemas, the `SessionBackend` seam with a member per capability, three
  doors (`./mcp` `createSessionsMcpServer`, `./http` `createHttpHandler`,
  `./acp` `serveAcpStdio`) and the conformance suite (`./conformance`).

  A new package: publishing it needs `pnpm release:new @kaperkunde/agent-sessions`
  first (npm's trusted publishing for a new name).

### Patch Changes

- a932b6c: Adds the `compact.instructions` capability: `compact_session` takes
  `instructions` only from a provider whose compaction does
  (`compaction.instructions`, true unless false). The `priority` values are
  spelled out (later queues, next steers, now interrupts and goes on), and the
  self-hosted profile matches what opencode serves.
- 6949eb5: `start_session` accepts `connectors: false` and an empty `extra_repos` from
  providers without them, as rule 6 says (they were refused as unknown
  arguments). An environment id may start with a digit. The `codex_cloud`
  profile has `signin`.
- daca92c: The self-hosted (opencode) profile adds `commands` (run_command: /compact,
  /model, /init, /review) and `environments.create` (create_environment makes a
  workspace template: setup script and toolchain, no network rules), as
  kaperkunde/opencode-sessions-mcp serves them.
- Updated dependencies [711ea04]
  - @kaperkunde/mcp@0.7.0
