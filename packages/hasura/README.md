# @kaperkunde/hasura

Everything an app needs to talk to Hasura, written once: signed JWTs, the
server and user clients, the GraphQL courier, hook helpers, and the
`kk-hasura` CLI that renders other packages' SQL and metadata templates into
your app. Nothing in here names a table, role or env var; the app passes them.

Peer dependencies (all optional, install what you import): `@apollo/client`
^4.3 (which itself needs `rxjs` ^7), `graphql` ^17, `graphql-ws` ^6, `react` ^19.

## `@kaperkunde/hasura/server`

| Export                                                                                                                            | What it gives                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `mintHasuraJwt({ userId, secret, role, allowedRoles?, claims?, ttlSeconds?, namespace? })`                                        | An HS256 token: `sub`, `exp`, and the `x-hasura-*` claims. Extra `claims` (a hat, a runner flag) are copied as given.                     |
| `parseJwtSecret(raw)`, `jwtExpiry(token)`                                                                                         | The key out of `HASURA_GRAPHQL_JWT_SECRET` (JSON or bare); `exp` of a token.                                                              |
| `createServerClient({ endpoint, adminSecret, role })`                                                                             | `{ request(req), execute(query, variables) }`: admin secret plus a named role, no cache. `execute` returns data or throws `HasuraError`.  |
| `forwardGraphql(request, { endpoint, token, role, onResult? })`                                                                   | The courier: carries a document under the caller's own token and role, returns Hasura's answer untouched. `onResult` is the tracing hook. |
| `hasuraHeaders`, `hasuraAdminHeaders`, `postGraphql`, `unexplainedRefusal`, `UNEXPLAINED`                                         | Building blocks of the above.                                                                                                             |
| `introspectSchema(opts)`, `createSchemaCache(ttl)`, `schemaIndex(schema, { intro?, outro? })`, `schemaText(schema, type?, opts?)` | The graph as one role sees it; a one-line-per-table index; one type; or all of it; a near-miss hint for a wrong name.                     |
| `verifyHookSecret(header, secret)`                                                                                                | Constant-time check of the shared secret on event and cron hooks; false when no secret is configured.                                     |
| `parseEventTrigger(body)`, `parseCronTrigger(body)`                                                                               | Typed reading of Hasura's event-trigger and cron payloads (`op`, `old`, `new`, `sessionVariables`, retries; `scheduledTime`, `payload`).  |

```ts
import {
  mintHasuraJwt,
  forwardGraphql,
  parseEventTrigger,
  verifyHookSecret,
} from "@kaperkunde/hasura/server"

const token = mintHasuraJwt({
  userId: session.user.id,
  secret: process.env.HASURA_JWT_KEY!,
  role: "user",
})
const { body } = await forwardGraphql(
  { query: "{ things { id } }" },
  { endpoint: process.env.HASURA_ENDPOINT!, token, role: "user" },
)

// POST /api/hooks/things
if (!verifyHookSecret(req.headers["x-hook-secret"], process.env.HOOK_SECRET)) {
  return new Response(null, { status: 401 })
}
const event = parseEventTrigger(await req.json())
```

## `@kaperkunde/hasura/client`

| Export                                                                                       | What it gives                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `createUserClient({ endpoint, wsEndpoint?, getToken, role, wsRetries?, reconnect?, page? })` | An Apollo client over HTTP and graphql-ws. `getToken` is asked for every request and socket connect, and again `refreshBeforeMs` (default 60s) before the token expires; a changed token reconnects the socket. A dropped socket parks its subscriptions (no error, data kept) and is tried again by itself: nothing while the page is hidden, then a round of tries with backoff once it shows, with a fresh token first where the close says the old one was refused. Only a round that fails fires `onConnectionLost`. Returns `{ client, socket, status, onStatus, tokens, onConnectionLost, dispose }`. |
| `getUserConnection(opts)`, `dropClient({ endpoint, role, cacheKey? })`                       | The cached connection per endpoint + role + `cacheKey` (a user id), and letting go of one (closes the socket).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `isConnectionLost(error)`                                                                    | True for the socket's own `Socket closed` error, false for a failed HTTP request.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `createResilientSocket({ client, prepare?, policy?, page? })`, `browserPage()`               | The parking wrapper on its own, over a graphql-ws client made with `retryAttempts: 0`; the browser's `visibilitychange`, `pageshow`, `online` and `focus`.                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `nextLossStep`, `onReturnStep`, `isAuthClose`, `DEFAULT_RECONNECT_POLICY`                    | The rules, pure: wait while hidden, give up offline, after the tries (5) or the time (15s), or when the token cannot be had; reconnect an open socket silent for 45s when the page comes back.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `reconnect: { persistent: true }`, `keepAliveMs`, `socketLooksDead`, `socket.probe()`        | For a page that must outlive a dead zone: `persistent` never gives up for want of tries, time or a network (the subscriptions stay parked, the screen as it is; only a token that cannot be had still gives up). The socket pings every `keepAliveMs` (default 10s, 0 is off) and, once the server has answered a ping, an open socket silent for `deadAfterMs` (25s) while the page is visible is closed and brought back; a server that never pongs is left alone. `probe(staleMs?)` asks for the same check when something else (an HTTP request) shows the network was away.                             |
| `retryWhilePassing`, `isPassingStatus`                                                       | Ask for a token (or anything) again through a deploy: a network failure or a 5xx is retried with backoff (`PATIENT_RETRY_MS`), only a real answer is returned.                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `createPendingWrite`, `passingFailure`                                                       | A write the screen shows at once and sends as the connection allows: retried with backoff while it fails on the way, only the latest value, one at a time, `flush()` when the connection is back.                                                                                                                                                                                                                                                                                                                                                                                                            |
| `createServerWatch`, `reloadDecision`                                                        | Watches the app's own health route (build id and up/down, with a timeout for requests a dead zone hangs), and decides whether a page loads a new build now, offers it, or leaves it.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `createTokenSource({ getToken, refreshBeforeMs })`                                           | The refresh-before-expiry timer on its own.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `<WithHasura>`, `useHasuraConnection()`                                                      | React provider taking the session's `token` and `refreshSession` as props. While a dropped socket is tried again it draws your optional `renderReconnecting()` beside the children (never in place of them). Only a round that fails draws your `renderLost({ onReturn, returning })` over the subtree; `onReturn` refreshes the session and rebuilds client and socket on the same cache, and is pressed by itself once when the reader comes back to the screen (visible again, online).                                                                                                                   |

```tsx
"use client"
import { WithHasura } from "@kaperkunde/hasura/client"

;<WithHasura
  endpoint={process.env.NEXT_PUBLIC_HASURA_ENDPOINT!}
  role="user"
  token={session.hasuraToken}
  cacheKey={session.userId}
  refreshSession={async () => (await refetchSession()).hasuraToken}
  renderLost={({ onReturn, returning }) => (
    <button onClick={onReturn} disabled={returning}>
      Reconnect
    </button>
  )}
  fallback={<SignIn />}
>
  {children}
</WithHasura>
```

## `kk-hasura`: packages that ship database objects

A package such as `@kaperkunde/jobs` ships SQL and
metadata as templates under its own `hasura/` directory; `kk-hasura` renders
them into your app with your names.

```
hasura/manifest.json    { "name": "@kaperkunde/<pkg>", "vars": { "<var>": { "description", "default"? } } }
hasura/migrations/<13-digit version>_<snake_name>/up.sql, down.sql
hasura/metadata/tables/<name>.yaml.tmpl     (optional; the name is logical: the rendered file is named <schema>_<table>.yaml from its table.name)
hasura/metadata/functions.yaml.tmpl         (optional; a YAML list of function entries)
```

Templates use `{{var}}` and nothing else. An undeclared variable, a variable
with no value, and a stray `{{` are hard errors. Every package accepts the
standard variables `prefix`, `owner_table`, `owner_id_column`,
`owner_id_type`, `server_role`, `user_role` and `schema` (default `public`),
plus whatever its manifest declares.

The app's `kaperkunde.json`:

```json
{
  "hasura": {
    "database": "main",
    "migrationsDir": "hasura/migrations/main",
    "metadataDir": "hasura/metadata/databases/main"
  },
  "packages": {
    "@kaperkunde/jobs": {
      "vars": {
        "prefix": "job_",
        "owner_table": "users",
        "owner_id_column": "id",
        "owner_id_type": "text",
        "server_role": "server",
        "user_role": "user"
      },
      "adopted": []
    }
  }
}
```

```bash
kk-hasura sync            # render every not-yet-synced version, merge metadata, write kaperkunde.lock.json
kk-hasura sync --check    # exit 1 on drift, an edited synced file or a shared version; writes nothing (use it in CI)
```

- A migration is written to `migrationsDir/<version>_<name>/` with the same
  version and name the package gave it. Versions are only ever added, never
  rewritten: if the package or your `vars` change what an already-synced
  version renders to, sync fails.
- No two folders in `migrationsDir` may share a version, your own migrations
  included: Hasura tracks a migration by its version alone. `sync` (which then
  writes nothing) and `sync --check` both fail and name the folders. Where a
  package's migration meets one of yours, give yours another version, or list
  the version in `adopted` if yours already creates the same objects.
- `adopted` lists versions you already applied by hand (a live database with
  the objects under the same names): they are recorded in the lock, not
  written, and a package whose versions are all adopted writes no metadata.
- Table templates are written to `metadataDir/tables/<file>` and listed in
  `tables/tables.yaml` as `!include`; function entries are merged into
  `metadataDir/functions.yaml` by name, keeping your comments and other
  entries.
- `kaperkunde.lock.json` holds each package's version, the sha256 of every
  rendered migration and metadata file. `--check` fails if any synced file
  was edited or went missing, the lock is stale, or a new version is waiting.
- Role checks inside shipped SQL read `current_setting('hasura.user', true)`
  against the injected `server_role`.

The same engine is exported from `@kaperkunde/hasura/sync` (`runSync`,
`planSync`, `renderTemplate`, `loadPackage`) for tests and custom tooling.
