# @kaperkunde/kaido

Files issues in [Kaido](https://github.com/kaperkunde/kaido) from an app,
through its [intake API](https://github.com/kaperkunde/kaido/blob/main/docs/intake-api.md).

| Import                      | What it gives                                                                                               | Peers                    |
| --------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------ |
| `@kaperkunde/kaido`         | `createKaido`; `personReport`, `agentReport`, `serverReport`; `redact`, `pagePath`, `personId`. Server only |                          |
| `@kaperkunde/kaido/route`   | `createReportRoute`: the handlers behind the form                                                           |                          |
| `@kaperkunde/kaido/react`   | `ReportForm`: an unstyled form                                                                              | `react`                  |
| `@kaperkunde/kaido/mcp`     | `reportProblemTool` for the app's MCP server                                                                | `@kaperkunde/mcp`, `zod` |
| `@kaperkunde/kaido/ai`      | `reportProblemTool` for the app's own AI agent                                                              | `ai`, `zod`              |
| `@kaperkunde/kaido/testing` | `createFakeKaido`: a stand-in for Kaido                                                                     |                          |

Peers are optional and tested against `@kaperkunde/mcp` 0.4, `ai` 7.1.15,
`react` 19.3.1 and `zod` 4.6.7.

## The client

```ts
import { createKaido, serverReport } from "@kaperkunde/kaido"

export const kaido = createKaido({
  url: process.env.KAIDO_URL,
  key: process.env.KAIDO_API_KEY,
})

const sent = await kaido.send(
  serverReport({ problem: "mail-refused", text: "The mail server said 550." }),
)
if (sent.ok) remember(sent.issue)
```

- **Off without a key**: `enabled` is false and `send` answers `UNAVAILABLE`.
  Also with an address that is not https, which is logged once. http works on
  this machine only (`localhost`), for tests.
- **It tries again** after a network error, a 429 and a 5xx: 3 tries, 5 seconds
  each, 15 seconds in all, waiting as long as `Retry-After` says when that
  fits. Every try of a report has the same `Idempotency-Key`. A Kaido that does
  not know that header can file a report twice when its answer got lost.
- **It never throws**, follows no redirect, and logs neither the key nor the text.

A server that reports the same failure on every request floods Kaido: remember
that you sent it.

## Reports

Only `personReport` with an account whose `emailConfirmed` is true marks an
address as trusted. Everything else is an address nobody confirmed, or
anonymous. **Agent and server reports are always anonymous, and a Kaido app
refuses those until its settings allow anonymous reports.**

The builders take out of the text and the metadata: email and IP addresses,
what looks like a secret, the query and fragment of URLs, and the words you
pass as `hide` (names, messages). This is a safety net. It does not know a
name you do not pass, so do not put personal data in on purpose.

`logs` takes log files, as `{ name, text }`: the first 5 that are not empty,
with 1 MiB of text together. Of longer ones the end is kept. They are redacted
like the text, but a log holds more that no pattern knows: pass `hide`, and
send only what is needed. A Kaido that refuses them gets the report without;
`sent.logs` is how many it stored.

The reporter in Kaido, and in its webhooks, is `user:<id>`, `visitor:<id>`,
`agent:<agent>:<caller>` or `server:<name>`; `personId` gives a person's.

## The route and the form

```ts
// app/api/report/route.ts
export const { GET, POST } = createReportRoute({
  kaido,
  who: async (request) => {
    const user = await sessionUser(request.headers)
    return user
      ? {
          kind: "account",
          id: user.id,
          email: user.email,
          emailConfirmed: user.emailVerified,
        }
      : null
  },
  metadata: () => ({ appVersion }),
})
```

```tsx
<ReportForm action="/api/report" className="report" />
```

One person may send 10 reports an hour and one address 40 (`limits`), counted in
this process. Set `clientIp` when more than one proxy is in front of the app.
Somebody `who` does not know is told apart by a keyed hash of their address.
Requests from another site are refused; an app with clients that are not
browsers says which to take with `allow`. `page` changes paths that hold a code.
Fields in the form's `extra` reach `who`, `metadata` and `hide` as sent, so
check them.

With `logs: true` the route takes `logs` in the body as well, a list of
`{ name, text }`, and a request of 2 MiB instead of 64 KiB. Without it they
are ignored. The form has no field for them; pass them in `extra`, and tell
people that they go along.

## The tools

```ts
import { reportProblemTool } from "@kaperkunde/kaido/mcp"

reportProblemTool<Caller>({
  kaido,
  agent: "mcp",
  caller: (app) => app.userId,
})
```

```ts
import { reportProblemTool } from "@kaperkunde/kaido/ai"

const tools = kaido.enabled
  ? {
      report_problem: reportProblemTool({
        kaido,
        agent: "assistant",
        caller: teamId,
        hide: () => namesIn(teamId),
      }),
    }
  : {}
```

Each caller may send 5 reports an hour (`limit`). When `hide` throws, nothing is
sent.

## Tests

```ts
const fake = createFakeKaido()
const kaido = createKaido({ url: fake.url, key: fake.key, fetch: fake.fetch })
// … use the app …
expect(fake.reports).toHaveLength(1)
```

`answerNext("network", { status: 503 })` makes it fail first.
`createFakeKaido({ anonymous: true })` takes anonymous reports. For an app in
another process, `await fake.listen(4010)` serves it, and `GET /taken` answers
what it has taken.
