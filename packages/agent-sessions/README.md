# @kaperkunde/agent-sessions

One way to drive coding-agent sessions, whoever runs them: Claude Code
cloud, Codex cloud, a self-hosted harness on an OpenAI-compatible gateway,
or any ACP agent. It is the **Agent Sessions** protocol (v0), an extension
of [ACP](https://agentclientprotocol.com) under the `gg.pcp` namespace,
served three ways with the same operations, arguments and answers: MCP
tools, a REST API with server-sent events, and ACP over stdio.

- [docs/agent-sessions.md](docs/agent-sessions.md): the spec. Which ACP
  methods are required, the extension methods, capabilities, the state
  enum, the rules, the error codes, and a provider differences table made
  from `PROVIDERS`.
- [openapi.yaml](openapi.yaml): the HTTP API (OpenAPI 3.1), made from the
  MCP tools' own schemas. Redocly's recommended-strict rules pass on it in
  the tests.

## A provider in four parts

A provider implements `SessionBackend`: the core members (`list`, `get`,
`status`, `send`, `interrupt`, `start`, `sessionId`, `provider`) and an
optional member for each capability it has (`prompts`, `sideQuestions`,
`archive`, `usage`, `models`, `signin`, …). `capabilitiesOf(backend)` reads
the capabilities off the members, so a provider cannot claim one it does not
implement, and every door serves only what they bring.

```ts
import { createSessionsMcpServer } from "@kaperkunde/agent-sessions/mcp"
import { createHttpHandler } from "@kaperkunde/agent-sessions/http"
import { serveAcpStdio } from "@kaperkunde/agent-sessions/acp"

const answered = new Set<string>() // prompts answered once, across doors

const mcp = createSessionsMcpServer(backend, { answered }) // connect any transport
const http = createHttpHandler(backend, { token, answered }) // (Request) => Response
await serveAcpStdio(backend, { input: process.stdin, output: process.stdout })
```

And it proves itself with the conformance suite (Vitest, an optional peer):

```ts
import {
  describeBackend,
  describeProfile,
} from "@kaperkunde/agent-sessions/conformance"

describeBackend("my provider", () => myHarness()) // a Harness over a fake of the service
describeProfile("self_hosted", () => myBackend()) // matches its PROVIDERS entry
```

`fakeHarness()` is an in-memory provider with every capability, for callers'
own tests.

## Exports

| Entry                                        | What                                                                                                                                      |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `.`                                          | Types, zod schemas, `SessionBackend`, capabilities and `OPERATIONS`, errors, the shared rules (prompts, start, environments), `PROVIDERS` |
| `./mcp`                                      | `createSessionsMcpServer`, `sessionTools`, `callSessionTool`, `SESSION_META_KEYS`                                                         |
| `./http`                                     | `createHttpHandler`, `openapiDocument`, `HTTP_STATUS`                                                                                     |
| `./acp`                                      | `createAcpAgent`, `serveAcpStdio`, `ACP_ERRORS`                                                                                           |
| `./conformance`                              | `describeBackend`, `describeProfile`, `fakeHarness`, `coreOf`                                                                             |
| `./openapi.yaml`, `./docs/agent-sessions.md` | The documents                                                                                                                             |

Peers: `zod` always; `@modelcontextprotocol/server` for the three doors and
the conformance suite (the HTTP and ACP doors run the MCP tools); `vitest`
for the conformance suite only.

## Errors at the seam

A backend **throws** the typed errors of `errors.ts` (`Refusal`, `NotFound`,
`Unsupported`, `BackendFailure`, `SignedOut`) rather than returning a
`Result`: what fails there is a call on its way through a remote service,
and each door turns them into its own answer in one place (`errorOf`: an
MCP tool error with `_meta["gg.pcp/error"].code`, an HTTP status, an ACP
error code). Anything else thrown is a fault, and its words never reach the
caller. A failed start that may have made a session is marked
(`markStarted`), and every door says so first and never starts again.

## Updating the documents

`pnpm spec` writes `openapi.yaml` and the spec's two tables from the code;
the tests fail while either is out of date.
