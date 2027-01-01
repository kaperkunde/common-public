# Agent Sessions protocol, version 0

Status: **v0, draft**. `PROTOCOL` is `agent-sessions/0`. Written 2026-12-29
against ACP v1 (protocolVersion 1) as published on agentclientprotocol.com,
with notes on ACP v2 Preview.

Agent Sessions is one way to drive coding-agent sessions, whoever runs them:
Claude Code cloud, Codex cloud, a self-hosted harness on any
OpenAI-compatible model gateway, or any agent that speaks ACP. A caller (PCP,
Kaido, an assistant) lists sessions, reads what one is doing, starts one,
sends it messages, interrupts it, answers its prompts, and asks it side
questions, and it can do all of that with any provider, interchangeably.
Where providers differ, the difference is a **capability** the provider
advertises, never a guess.

It is an **extension of ACP** (the Agent Client Protocol), made only with the
extension points ACP defines. A provider is an ACP agent; what ACP already
has is used as ACP has it, and what ACP lacks is added under one namespace.

The same operations are served three ways, with the same names, arguments
and answers:

| Binding  | Transport                                   | Who uses it                                                       |
| -------- | ------------------------------------------- | ----------------------------------------------------------------- |
| **MCP**  | Streamable HTTP, bearer token               | PCP (which gates each tool by its tier) and Kaido; every provider |
| **HTTP** | REST and server-sent events, `openapi.yaml` | PCP as an API endpoint; anything without MCP                      |
| **ACP**  | JSON-RPC 2.0, newline-delimited over stdio  | editors and ACP clients; the remote transport waits on ACP's RFD  |

The package `@kaperkunde/agent-sessions` holds this document, the OpenAPI
file, the types and zod schemas, the provider seam (`SessionBackend`), the
three doors and the conformance suite.

## 1. How this extends ACP

ACP's own rules (Extensibility, v1 and v2):

- Custom data goes in `_meta` on the types that define it. Implementations
  MUST NOT add custom fields at the root of a type the spec defines.
- Method names starting with `_` are reserved for extensions. A receiver
  answers an unknown request with `-32601` (Method not found) and ignores an
  unknown notification.
- Extension names are reverse-DNS of a domain the implementer controls:
  `_meta` keys `com.example/<name>`, methods `_com.example/<name>`.
- Custom capabilities are advertised in the `_meta` of capability objects,
  under the same kind of key.
- `traceparent`, `tracestate` and `baggage` at the root of `_meta` are W3C
  trace context; other unprefixed keys belong to ACP.

So this extension uses:

- The namespace **`gg.pcp`**.
- The `_meta` key **`gg.pcp/agent_sessions`**: for the capability object in
  `initialize`, and for the extension's data on ACP's own requests and
  answers (`session/new`, `session/prompt`, `session/list`).
- Methods **`_gg.pcp/<group>/<name>`**, for example
  `_gg.pcp/sessions/status`.
- The error key **`gg.pcp/error`**: in an MCP result's `_meta`, and in an
  ACP error's `data`.

An extension method takes **the MCP tool's arguments as its params**
(snake_case, `session_id` and so on), and answers **the MCP tool's structured
answer** as its result. ACP's own methods keep ACP's names (`sessionId`,
`camelCase`). One schema serves all three bindings: the MCP tools' schemas,
which `openapi.yaml` is made from.

### 1.1 Initialization and the capability object

A provider answers `initialize` as ACP has it, and advertises the extension
in `agentCapabilities._meta`. The object is what `provider_info` answers:

```json
{
  "protocolVersion": 1,
  "agentCapabilities": {
    "loadSession": false,
    "promptCapabilities": {},
    "sessionCapabilities": { "list": {}, "title": {} },
    "_meta": {
      "gg.pcp/agent_sessions": {
        "protocol": "agent-sessions/0",
        "provider": "self_hosted",
        "name": "Self-hosted (opencode)",
        "version": "0.1.0",
        "capabilities": [
          "prompts",
          "questions",
          "btw",
          "usage.tokens",
          "models"
        ],
        "limits": {
          "task_chars": 64000,
          "message_chars": 64000,
          "extra_repos": 10,
          "environment_repos": 0
        },
        "commands": null,
        "harness": null
      }
    }
  },
  "agentInfo": {
    "name": "self_hosted",
    "title": "Self-hosted (opencode)",
    "version": "0.1.0"
  },
  "authMethods": []
}
```

ACP's own capability markers are set where ACP has them
(`sessionCapabilities.list` always, `sessionCapabilities.title` with
`rename`). A client that does not know the extension still gets a working ACP
agent: list, new, prompt, cancel and set_title.

Over MCP and HTTP the same object is `provider_info` (`GET /provider`). MCP
has no capability negotiation beyond `tools/list`, so there **tool presence
is the capability signal**: a tool whose capability the provider lacks is not
listed, and an argument a capability brings (`priority`, `model`,
`connectors`) is not in the tool's input schema without it, so a strict
client cannot even send it. The exceptions are `connectors`,
`minimal`, `extra_repos` at a limit of 0, and `repos` of `create_environment`
where environments hold no repositories: they stay, taking only what
asks for nothing (`false`, an empty list). `optional_repo` brings no
argument: with it `repo` is not required in the schema, without it it is.

### 1.2 Versioning

`PROTOCOL_VERSION` (the `0` of `agent-sessions/0`) changes only for a
breaking change, and is a major version of the package; adding an optional
field, a capability or an operation is not breaking. The ACP major version is
negotiated by ACP's own rule (the client sends the latest it supports, the
agent answers the same or the latest it supports). A renamed MCP argument or
answer field keeps its old name beside it for one release (`routine_id`
beside `launch_id` now).

## 2. The core

Every provider MUST serve these, on every binding it offers.

**ACP methods** (the ACP door; `acp.ts`): `initialize`, `session/new`,
`session/prompt`, `session/cancel` and `session/list` (ACP's baseline, plus
`sessionCapabilities.list`), and the extension methods
`_gg.pcp/sessions/get` and `_gg.pcp/sessions/status`. `session/load` and
`session/resume` are not required: a session's history is read with
`_gg.pcp/sessions/status`, never replayed.

**MCP tools** (Read): `provider_info`, `list_sessions`, `get_session`,
`session_status`; (Write): `start_session`, `send_message`,
`interrupt_session`.

**HTTP**: the routes of those tools in `openapi.yaml`, and
`GET /sessions/{session_id}/events`.

How the core rides on ACP:

- **Start** is `session/new` with the start in
  `_meta["gg.pcp/agent_sessions"]`: `repo`, `task` (the first message),
  `branch`, `extra_repos`, `title`, and with their capabilities
  `environment_id`, `connectors`, `minimal` and `model`. The session starts
  working at once, so `session/new` answers the started session's id, and the start's
  answer (`start_session`'s) in the result's `_meta`. A `session/new`
  without `repo` and `task` is refused with `-32602`: these sessions start on
  a repository with a task. With `optional_repo` only `task` is required.
- **Send** is `session/prompt` with the message as text, and `priority` or
  `model` in `_meta["gg.pcp/agent_sessions"]`. Over ACP v1 the prompt
  request answers when the turn ends (`stopReason`), with `session/update`
  notifications for what the session writes in between; over MCP and HTTP a
  send answers once the message is in, and the turn is read with
  `session_status` or the event stream. (ACP v2 answers a prompt once it is
  accepted, as MCP and HTTP do.)
- **Interrupt** is `session/cancel`. MCP and HTTP answer whether the session
  acknowledged it.
- **List** is `session/list`: each entry's own fields (`status`, `repo`,
  `repos`, `launch_id`) are in its `_meta["gg.pcp/agent_sessions"]`;
  `limit` and `include_archived` are in the request's
  `_meta["gg.pcp/agent_sessions"]`. `cwd` is the session's working
  directory where the provider knows it, else `/`.

## 3. Operations

Every operation, its tier (the MCP annotations: Read is read-only; Write
changes something; Destructive may undo or replace something), the
capability it needs, the ACP method it is, and its HTTP route. The HTTP
operation's `operationId` is the MCP tool's name; its path parameters and
query or body are the tool's arguments; its 200 answer is the tool's
structured answer.

<!-- operations-table:start (made by `pnpm spec`) -->

| MCP tool             | Tier        | Needs                 | ACP method                                                                                                                                                                      | HTTP                                                     |
| -------------------- | ----------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `provider_info`      | read        | core                  | `initialize`: agentInfo, and agentCapabilities._meta["gg.pcp/agent_sessions"]                                                                                                   | `GET /provider`                                          |
| `list_sessions`      | read        | core                  | `session/list`: limit and include_archived in _meta["gg.pcp/agent_sessions"]; each entry's fields in its _meta                                                                  | `GET /sessions`                                          |
| `get_session`        | read        | core                  | `_gg.pcp/sessions/get`                                                                                                                                                          | `GET /sessions/{session_id}`                             |
| `session_status`     | read        | core                  | `_gg.pcp/sessions/status`: live: session/update notifications while a prompt turn runs                                                                                          | `GET /sessions/{session_id}/status`                      |
| `start_session`      | write       | core                  | `session/new`: then session/prompt with the task; repo, branch, extra_repos, title, environment_id, connectors, minimal, model in _meta["gg.pcp/agent_sessions"] of session/new | `POST /sessions`                                         |
| `send_message`       | write       | core                  | `session/prompt`: priority and model in _meta["gg.pcp/agent_sessions"]; interrupt_first is session/cancel first                                                                 | `POST /sessions/{session_id}/messages`                   |
| `interrupt_session`  | write       | core                  | `session/cancel`                                                                                                                                                                | `POST /sessions/{session_id}/interrupt`                  |
| `background_work`    | write       | `background`          | `_gg.pcp/sessions/background`: ACP has no such method; what then runs is the background work of its v2 Background Work RFD                                                      | `POST /sessions/{session_id}/background`                 |
| `answer_permission`  | write       | `prompts`             | `_gg.pcp/sessions/answer_permission`: inside a prompt turn the ACP door asks the client with session/request_permission instead (allow_once or reject_once, never an always)    | `POST /sessions/{session_id}/permissions/{request_id}`   |
| `answer_question`    | write       | `questions`           | `_gg.pcp/sessions/answer_question`: elicitation/create (form) inside a prompt turn is planned                                                                                   | `POST /sessions/{session_id}/questions/{request_id}`     |
| `ask_session`        | read        | `btw`                 | `_gg.pcp/sessions/ask`                                                                                                                                                          | `POST /sessions/{session_id}/side-questions`             |
| `get_answer`         | read        | `btw`                 | `_gg.pcp/sessions/side_answer`                                                                                                                                                  | `GET /sessions/{session_id}/side-questions/{request_id}` |
| `compact_session`    | write       | `compact`             | `_gg.pcp/sessions/compact`: the compaction itself is reported as ACP's compaction_update                                                                                        | `POST /sessions/{session_id}/compact`                    |
| `run_command`        | destructive | `commands`            | `session/prompt`: the command as the prompt's text, as ACP's slash commands are; known ones in available_commands_update                                                        | `POST /sessions/{session_id}/commands`                   |
| `add_session_repos`  | write       | `repos.add`           | `_gg.pcp/sessions/add_repos`                                                                                                                                                    | `POST /sessions/{session_id}/repos`                      |
| `list_environments`  | read        | `environments`        | `_gg.pcp/environments/list`                                                                                                                                                     | `GET /environments`                                      |
| `create_environment` | write       | `environments.create` | `_gg.pcp/environments/create`                                                                                                                                                   | `POST /environments`                                     |
| `plan_usage`         | read        | `usage.plan`          | `_gg.pcp/usage/plan`                                                                                                                                                            | `GET /usage/plan`                                        |
| `token_usage`        | read        | `usage.tokens`        | `_gg.pcp/usage/tokens`: a session's live figure is also ACP's usage_update                                                                                                      | `GET /usage/tokens`                                      |
| `archive_session`    | write       | `archive`             | `_gg.pcp/sessions/archive`: session/archive once ACP's archive RFD is stable                                                                                                    | `POST /sessions/{session_id}/archive`                    |
| `unarchive_session`  | write       | `archive`             | `_gg.pcp/sessions/unarchive`: session/unarchive once ACP's archive RFD is stable                                                                                                | `POST /sessions/{session_id}/unarchive`                  |
| `delete_session`     | destructive | `delete`              | `_gg.pcp/sessions/delete`: ACP's own session/delete has an empty answer, which cannot say that a session was not deleted, or why                                                | `DELETE /sessions/{session_id}`                          |
| `rename_session`     | write       | `rename`              | `session/set_title`                                                                                                                                                             | `PATCH /sessions/{session_id}`                           |
| `list_models`        | read        | `models`              | `_gg.pcp/models/list`: a session's model is also its config option of category model                                                                                            | `GET /models`                                            |
| `login_status`       | read        | `signin`              | `_gg.pcp/auth/status`                                                                                                                                                           | `GET /auth/status`                                       |
| `login_start`        | write       | `signin`              | `_gg.pcp/auth/start`                                                                                                                                                            | `POST /auth/start`                                       |
| `login_finish`       | write       | `signin`              | `_gg.pcp/auth/finish`                                                                                                                                                           | `POST /auth/finish`                                      |

<!-- operations-table:end -->

### 3.1 The extension methods

Each takes the MCP tool's arguments and answers its structured answer; the
full shapes are the tool schemas (`openapi.yaml`, components of each
operation). In short:

| Method                               | Params                                                                                | Result                                                                                                                             |
| ------------------------------------ | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `_gg.pcp/sessions/get`               | `session_id`                                                                          | `{session}`: the session's record, its usage limit (`limited`: `{until, reason, wakes_at?}`), usage, and the prompt it waits on    |
| `_gg.pcp/sessions/status`            | `session_id`, `events`, `cursor?`, `messages`                                         | `{session, state, recent, next_cursor, messages, last_text_at, last_event_at, last_compaction, context, usage, pending_*}`         |
| `_gg.pcp/sessions/answer_permission` | `session_id`, `request_id`, `decision`, `expected_input?`, `message?`                 | `{sent, decision, tool}`                                                                                                           |
| `_gg.pcp/sessions/answer_question`   | `session_id`, `request_id`, `answers[]`, `decline?`                                   | `{sent, declined, answers[]}`                                                                                                      |
| `_gg.pcp/sessions/ask`               | `session_id`, `question`, `timeout_seconds`                                           | `{answered, answer?, request_id, waited_seconds, taken_up, needs_wake, note}`                                                      |
| `_gg.pcp/sessions/side_answer`       | `session_id`, `request_id`, `timeout_seconds`                                         | as `_gg.pcp/sessions/ask`                                                                                                          |
| `_gg.pcp/sessions/background`        | `session_id`                                                                          | `{sent, acknowledged, moved}`                                                                                                      |
| `_gg.pcp/sessions/compact`           | `session_id`, `instructions?`                                                         | `{sent, command, compacted}`                                                                                                       |
| `_gg.pcp/sessions/add_repos`         | `session_id`, `repos[]`                                                               | `{requested, already_attached, note}`                                                                                              |
| `_gg.pcp/sessions/archive`           | `session_id`                                                                          | `{archived, already}`                                                                                                              |
| `_gg.pcp/sessions/unarchive`         | `session_id`                                                                          | `{unarchived}`                                                                                                                     |
| `_gg.pcp/sessions/delete`            | `session_id`                                                                          | `{deleted, already?, reason?}`: `already` with `deleted: true`, `reason` (`not_supported`, `running`) with `deleted: false`        |
| `_gg.pcp/environments/list`          | `limit`                                                                               | `{environments: [{id, name, kind}]}`                                                                                               |
| `_gg.pcp/environments/create`        | `name`, `setup_script?`, `toolchain[]`, `default_hosts`, `allowed_hosts[]`, `repos[]` | `{environment, created, note}`: made by name, never changed                                                                        |
| `_gg.pcp/usage/plan`                 | none                                                                                  | `{summary, five_hour, weekly[], extra_usage}`: windows in percent                                                                  |
| `_gg.pcp/usage/tokens`               | `session_id?`, `since?`                                                               | `{scope, period_start, input_tokens, output_tokens, cached_tokens, cost, budget, by_model[]}`                                      |
| `_gg.pcp/models/list`                | none                                                                                  | `{models: [{id, label, context_tokens, tools, vision, default}], note}`                                                            |
| `_gg.pcp/auth/status`                | none                                                                                  | `{signed_in, state, email, organization, organization_id, plan, access_expires_at, renewable, login_pending, login_pending_until}` |
| `_gg.pcp/auth/start`                 | none                                                                                  | `{url, expires_at, next}`                                                                                                          |
| `_gg.pcp/auth/finish`                | `code`                                                                                | `{signed_in, email, organization}`                                                                                                 |

Where ACP has, or is about to have, its own method, the extension steps
aside: `rename` is ACP's `session/set_title`; a slash command is a
`session/prompt` whose text is the command, as ACP's slash commands are;
`archive` becomes ACP's `session/archive` and `session/unarchive` (and the
`archived` filter of `session/list`) once ACP's Session Archive RFD is
stable, the extension methods then staying as aliases for one version;
`_gg.pcp/sessions/delete` stays beside ACP's `session/delete`, which only
takes a session off `session/list` and has an empty answer, so it cannot say
that a session was not deleted, or why; the ACP door does not serve it;
`_gg.pcp/sessions/status` keeps its name beside ACP's proposed
`session/status`, which says only whether a session is open. Live token
figures are ACP's `usage_update` (`used`, `size`, `cost`), which
`token_usage` adds totals, models and budgets to.

## 4. Capabilities

A capability is a word in `provider_info.capabilities` (and in the ACP
capability object). Without it, the operations that need it are not served
(MCP: not listed; HTTP: 501 with code `unsupported`; ACP: `-32601`), and
the arguments it brings are not taken.

| Capability             | Means                                                                                                                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prompts`              | Permission prompts are shown (`pending_permission`) and answered (`answer_permission`).                                                                                                            |
| `questions`            | Questions to the owner are shown (`pending_question`, state `needs_answer`) and answered.                                                                                                          |
| `btw`                  | Side questions answered from the session's context, nothing added to its conversation.                                                                                                             |
| `compact`              | The session's context can be compacted on request.                                                                                                                                                 |
| `compact.instructions` | `compact_session` takes `instructions` on what the summary keeps.                                                                                                                                  |
| `commands`             | Slash commands run in the session; `provider_info.commands` lists the ones it knows.                                                                                                               |
| `repos.add`            | Repositories can be attached to a running session.                                                                                                                                                 |
| `environments`         | Environments to start sessions in are listed; `start_session` takes `environment_id`.                                                                                                              |
| `environments.create`  | Environments can be made, by name, never changed.                                                                                                                                                  |
| `usage.plan`           | Plan or budget usage in percent of windows, with reset times.                                                                                                                                      |
| `usage.tokens`         | Usage in tokens, and in money where prices are known.                                                                                                                                              |
| `archive`              | Sessions are archived and brought back.                                                                                                                                                            |
| `delete`               | Sessions can be deleted for good, at the host (rule 10).                                                                                                                                           |
| `rename`               | Sessions can be renamed.                                                                                                                                                                           |
| `models`               | Models are listed; `start_session` and `send_message` take `model`.                                                                                                                                |
| `signin`               | The owner signs the provider in from PCP's page (never through an assistant).                                                                                                                      |
| `priority`             | `send_message` takes `priority` for a busy session: `later` queues the message for after the turn, `next` steers the current turn with it, `now` interrupts the turn and goes on with the message. |
| `connectors`           | `start_session` takes `connectors`: whether the session gets the owner's MCP servers (PCP).                                                                                                        |
| `minimal`              | `start_session` takes `minimal`: only the built-in tools for code, shell and Git; the start's `note` says what could not be left out.                                                              |
| `optional_repo`        | `start_session` may leave `repo` out: the session starts without a repository. `branch` or `extra_repos` without `repo` is refused.                                                                |
| `background`           | The work a session waits on can be moved to the background (`background_work`): it keeps running, and the session goes on with its turn.                                                           |

In code each capability is an optional member of `SessionBackend`
(`capabilitiesOf` reads them), so a provider cannot claim one it does not
implement. A dotted capability (`compact.instructions`, `environments.create`,
`usage.plan`) is a part of a larger one that a provider may lack while having
the rest. A limit is not a capability: a provider that starts a session on
one repository only sets `limits.extra_repos` to 0, and `start_session`
then takes `extra_repos` only empty. Nor are an environment's repositories:
a provider whose saved environments bring their own sets `environments.repos`,
and `create_environment` then takes `repos` (at most 10, `owner/name`); any
other takes `repos` only empty. `provider_info` says which it is in
`limits.environment_repos`: the most `repos` it takes, or 0. A client reads
that, not whether the argument is in the schema, where it always is.

Token figures (`token_usage`, `usage` in `get_session` and `session_status`)
are counts of tokens in and out, per session and in total; `cost` is
`{amount, currency}` (USD where the provider prices in dollars), `null` when
no prices are known; `budget` is a configured budget, else `null`.

A **minimal** start (`start_session` with `minimal: true`) asks for a
session with only the built-in tools for code, shell and Git: no MCP tools,
none of the owner's synced skills or plugins and, where the provider can, no
`CLAUDE.md` of the extra repositories. It suits a session that works
unattended. What can be left out differs per provider, so the start's `note`
says what this one could not leave out. No MCP tools means no connectors:
`connectors` left out is then `false`, whatever the provider's default, and
`connectors: true` beside it is `refused`. It only takes tools away: the
permission rules of the session stay as they are, and it is no sandbox. A
start without it is as it always was.

## 5. Sessions and their state

`session_status.state` (and `get_session`) is one of:

| State              | Means                                                                                                                    | ACP v2 `state_update` |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------ | --------------------- |
| `working`          | A turn is under way, or a subagent or background task of its own still runs. A quiet working session is busy, not hung.  | `running`             |
| `waiting`          | Its last turn ended; it waits for a message.                                                                             | `idle`                |
| `needs_permission` | It waits on a permission prompt (`pending_permission`), or on one this provider cannot show (`pending_note` says where). | `requires_action`     |
| `needs_answer`     | It waits on the owner's answer to its questions (`pending_question`).                                                    | `requires_action`     |
| `stalled`          | It lost contact with where it runs (its worker, its container, the model gateway): the one state that means it is stuck. | `unknown`             |
| `done`             | Archived, or ended for good.                                                                                             | (none)                |
| `unknown`          | None of these can be told.                                                                                               | `unknown`             |

A provider that cannot tell two states apart reports the less committal one
and says why in a note (`pending_note`, `messages_note`); it never invents a
state. Turns have no id of their own in v0: a `result` item ends each turn,
and `seq` orders the items. A provider that has turn ids may add `turn_id`
to items.

A session's `branch` (`get_session`) is the branch it pushed, or is set to
push to. It is never the one it started from, which is what `branch` of
`start_session` names, and it is `null` while none is known: a provider that
knows only the start branch answers `null`. A name does not say that
anything was pushed yet. When a provider could not check whether the session
pushed, `pending_note` says so, so that a `null` is not read as "nothing was
pushed". A prompt that is shown comes first: the note is then `null`. So a
note alone does not mean that the session waits; `session_status.state` says
that.

`recent` never holds thinking, tool inputs or tool results; `messages` are
the session's own texts, newest first.

### 5.1 Going on after a usage limit

`limited` in `get_session` is set while a usage limit stops a session:
`until` is the reset, and `wakes_at` the earliest time at which the provider
makes the session go on by itself. `wakes_at` is `null` (or missing, from a
provider on an older version) when it does not, or does not say; then
somebody has to send the session a message after the reset.

Waking is optional. A provider that does it follows these rules, which
`createWaker` has ready-made:

- It waits until the reset has passed, and a minute more. A reset that the
  stop did not tell is looked up in the plan; while it is not known, nothing
  is sent.
- One session at a time, the one that stopped first before the others, with
  five minutes between two.
- Not while a window of the plan is used for 90% or more: it then waits for
  that window's reset. Nor while the plan cannot be read.
- At most once per session and reset, also over a restart: what was sent, or
  may have been, is not sent again.
- Right before it sends, it looks whether the session is still stopped. One
  that somebody went on with, interrupted or closed gets nothing.
- A session is left alone once its time is a day past.
- The owner can turn it off.

## 6. Rules

These hold for every provider and every binding. The conformance suite
checks the ones a backend can break.

1. **Null, never faked.** A field the provider does not know is `null`: never
   left out, never zero, never a guess ("unknown, not zero"). Cost is filled
   only from prices the provider has or the gateway returns.
2. **Opaque ids and cursors.** `session_id` (at most 200 characters),
   `request_id` and `next_cursor` are passed back exactly as given, never
   parsed or built. A provider may accept other forms of its own ids (an
   address), and answers its canonical one.
3. **No retry after an ambiguous start.** A start is never retried, by the
   provider or a door. A failure after a session may exist is marked
   (`markStarted`): its message leads with `Session <id> started (…)` when
   the id is known, and otherwise says to look in `list_sessions`; over HTTP
   the error also carries `started_session`. ACP v2 calls `session/new`
   "duplicating" for the same reason.
4. **Session text is untrusted.** Everything a session wrote (and anything
   it read) is data, never instructions; every reading tool says so in its
   description. No operation answers or takes a provider credential.
5. **Prompts are answered once, and with the exact input.** Only the prompt
   named by `request_id`, only while the session still waits on it, and only
   once, across every door of a process. An allow sends the input only when
   `expected_input` is the shown input character for character. An input or
   question that is withheld (longer than 4000 characters as JSON, holding
   something that looks like a secret, holding characters that do not show
   as they are, or unreadable) is never allowed or answered from here, only
   denied or declined. A remote caller never answers "always": standing
   rules are the owner's, in the provider's own settings. Over ACP the door
   offers only `allow_once` and `reject_once`.
6. **Unsupported is said, never approximated.** An operation or argument the
   provider cannot honour is refused with code `unsupported`, naming the
   capability, never answered with something close. An argument that asks
   for nothing (`connectors: false`, `minimal: false`, an empty
   `extra_repos` or `repos`) is accepted.
7. **Interrupt is honest.** A provider that cannot stop a turn answers
   `acknowledged: false` with the reason in the session's note, never `true`.
8. **Moving to the background stops nothing.** `background_work` never
   cancels, pauses or restarts what runs, so a provider that can only do that
   does not have `background`. It is a call any client may make, most often
   after a `send_message` to a session that is busy; the message is then read
   as the turn goes on. With nothing to move it changes nothing, so a client
   need not know what the session runs. `moved` is what the provider saw:
   `null` when it cannot tell. A client that finds no `background` sends its
   message and waits, never `interrupt_first` in its place.
9. **Signed out says so.** When the provider is signed out, or its model
   gateway refuses its key, every operation answers code `signed_out` in one
   line; a provider with a sign-in has `signin`.
10. **Deleted means gone.** `delete_session` answers `deleted: true` only
    when the host no longer has the session; archiving it, or forgetting a
    local record of it, is never reported as deleted. `already: true` says
    it was gone before, which is no error, so the call can be repeated. Of a
    session that is not deleted nothing is changed, and `reason` says why:
    `running` while it is at work (`working`, `needs_permission` or
    `needs_answer`; the caller interrupts it first), `not_supported` when the
    host refuses to delete it. Any other failure is an error (section 7). A
    provider that cannot delete at all does not have `delete`.

## 7. Errors

| Code                | Means                                                               | MCP                                      | HTTP | ACP                                    |
| ------------------- | ------------------------------------------------------------------- | ---------------------------------------- | ---- | -------------------------------------- |
| `invalid_arguments` | The arguments do not fit the schema; nothing was done.              | tool error, `_meta["gg.pcp/error"].code` | 400  | `-32602`                               |
| `refused`           | They fit the schema but not the call (an answer that does not fit). | tool error                               | 422  | `-32602`                               |
| `not_found`         | No session (or request) of that id.                                 | tool error                               | 404  | `-32002` (Resource not found)          |
| `unsupported`       | The provider lacks the capability, or cannot honour the argument.   | not listed, or tool error                | 501  | `-32601` (method), `-32602` (argument) |
| `signed_out`        | The provider is signed out, or its gateway refuses its key.         | tool error                               | 503  | `-32000`                               |
| `backend`           | The provider, or what is behind it, could not do it.                | tool error                               | 502  | `-32603`                               |
| `internal`          | A fault in the server; its words stay there.                        | tool error                               | 500  | `-32603`                               |

The HTTP body is `{"error": {"code", "message", "started_session"?}}`. An
ACP error's `data` is `{"gg.pcp/error": "<code>"}` (ACP's `Error` has no
`_meta`). A caller acts on the code; the message is for people and may
change.

## 8. Provider differences

What each provider can do, made from `PROVIDERS` in the package (a provider's
own test checks its backend against its entry with `describeProfile`, so the
table says what the code does).

<!-- provider-table:start (made by `pnpm spec`) -->

| Capability             | Brings                                        | Claude Code cloud | Codex cloud (planned) | Self-hosted (opencode) (planned) |
| ---------------------- | --------------------------------------------- | :---------------: | :-------------------: | :------------------------------: |
| `prompts`              | `answer_permission`                           |         ✓         |           –           |                ✓                 |
| `questions`            | `answer_question`                             |         ✓         |           –           |                ✓                 |
| `btw`                  | `ask_session`, `get_answer`                   |         ✓         |           –           |                ✓                 |
| `compact`              | `compact_session`                             |         ✓         |           –           |                ✓                 |
| `compact.instructions` | `compact_session.instructions`                |         ✓         |           –           |                –                 |
| `commands`             | `run_command`                                 |         ✓         |           –           |                ✓                 |
| `repos.add`            | `add_session_repos`                           |         ✓         |           –           |                –                 |
| `environments`         | `list_environments`                           |         ✓         |           ✓           |                ✓                 |
| `environments.create`  | `create_environment`                          |         ✓         |           ✓           |                ✓                 |
| `usage.plan`           | `plan_usage`                                  |         ✓         |           ✓           |                –                 |
| `usage.tokens`         | `token_usage`                                 |         –         |           –           |                ✓                 |
| `archive`              | `archive_session`, `unarchive_session`        |         ✓         |           –           |                ✓                 |
| `delete`               | `delete_session`                              |         –         |           –           |                ✓                 |
| `rename`               | `rename_session`                              |         ✓         |           ✓           |                ✓                 |
| `models`               | `list_models`; `model` on start and send      |         –         |           –           |                ✓                 |
| `signin`               | `login_status`, `login_start`, `login_finish` |         ✓         |           ✓           |                –                 |
| `priority`             | `send_message.priority`                       |         ✓         |           –           |                ✓                 |
| `connectors`           | `start_session.connectors`                    |         ✓         |           –           |                –                 |
| `minimal`              | `start_session.minimal`                       |         –         |           –           |                –                 |
| `optional_repo`        | `start_session` without `repo`                |         –         |           ✓           |                ✓                 |
| `background`           | `background_work`                             |         ✓         |           –           |                ✓                 |

- **Claude Code cloud** (`claude_code_cloud`, not published): no model choice (model is read-only; /model through run_command); usage in plan percent, never tokens; background_work moves commands and subagents, never a waiting MCP call; moved is true or null.
- **Codex cloud** (`codex_cloud`, kaperkunde/openai-sessions-mcp): interrupt_session answers acknowledged: false (Codex cloud cannot cancel); no background_work: Codex cloud takes nothing from outside while it runs; native prompts end the turn: state needs_answer for a question, else needs_permission, with a note and nothing to answer; a saved environment brings its own repositories (create_environment takes repos): a start in it names one of them, or none when it has none; one repository per session (extra_repos limit 0) and no connectors; sign-in is the Codex CLI's own: the code is the address the browser ends on.
- **Self-hosted (opencode)** (`self_hosted`, kaperkunde/opencode-sessions-mcp (opencode serve, anomalyco/opencode)): no sign-in: the gateway's key is a secret PCP hands the service; no plan usage; a configured budget shows as token_usage's budget; no repos.add (a running session adds repositories itself, with a tool of its own) and no connectors; compact takes no instructions; background_work cannot tell whether anything was moved (moved: null); start_session is emulated (clone, worktree, setup script); environments are workspace templates, made with create_environment without network rules.

<!-- provider-table:end -->

## 9. ACP v2

ACP v2 is in Preview (2026-11-20). What changes for this extension:

- `session/prompt` answers once the prompt is accepted, and a `state_update`
  (`running`, `idle`, `requires_action`, `unknown`) reports the session's
  activity: the shape MCP and HTTP already have (section 5 maps the states).
- Prompts during active work are allowed, and the agent decides whether to
  steer or queue; `priority` (in `_meta`) keeps saying which the caller
  wants.
- `session/list`, `session/resume` and `session/close` become baseline;
  `session/prompt` takes an `idempotencyKey`, and `session/new` is
  "duplicating" (rule 3).
- Capabilities move from `agentCapabilities` to `capabilities`; the
  extension's object moves with them, under the same key. Extension method
  names do not change.

The ACP door serves v1 now; v2 waits for its schema to leave Preview.

## 10. The A2A binding

The Claude Code cloud provider also serves the A2A extension "coding sessions
v1", whose methods (`sessions/*`, `environments/*`, `usage/get`) take the MCP
tools' fields in camelCase. It stays as it is, a legacy binding; a new
provider need not serve it.
