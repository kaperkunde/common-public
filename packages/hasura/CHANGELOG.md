# @kaperkunde/hasura

## 1.1.0

### Minor Changes

- 3120d69: `kk-hasura sync`, with and without `--check`, now fails when two folders in `migrationsDir` share a version, and names them. The app's own migrations count, and so do those sync is about to write; nothing is written then.

  If the check starts to fail after this update, give one of the named migrations its own version. A database that already recorded the old version will see the renamed migration as new: where its SQL has run there already, mark it as applied (`hasura migrate apply --version <version> --skip-execution`) instead of running it again. Where a package's migration meets one of yours that creates the same objects, list the version in `adopted` instead.

## 1.0.1

### Patch Changes

- a5ae11f: `engines.node` is `>=24`: the oldest Node the packages run on, not the one they are developed with.

## 1.0.0

### Major Changes

- 69201bc: `@kaperkunde/hasura/client` now needs `@apollo/client` 4 (`^4.3.12`); version 3 no longer works. `passingFailure` reads Apollo 4's errors, so a pending write is still retried through a 5xx or a dropped connection and still let go when Hasura refuses it.

  To migrate: install `@apollo/client@^4.3.12` and `rxjs@^7.3.0` (a peer dependency of Apollo 4), and follow Apollo's own migration guide for the app's code. In short, React hooks and `ApolloProvider` come from `@apollo/client/react`, `ApolloClient` takes no type argument (`UserConnection["client"]` is a plain `ApolloClient`), and errors arrive as themselves instead of an `ApolloError` with `networkError` and `graphQLErrors`. An error your own `getToken` throws also arrives as itself: `passingFailure` retries it only if it looks like a network failure (a `TypeError` from fetch, a timeout), so throw one of those for a failure that will pass. The `/server` and `/sync` entries do not change.

### Patch Changes

- 18c1532: Drop two initial values that were always overwritten, in the fake LLM server and in `createServerWatch`, as ESLint 10 asks. No change in behaviour.

## 0.2.0

### Minor Changes

- 75e0c50: Keep a long-lived client connected through dead zones and deploys, and notice a socket that died silently.

  - `reconnect: { persistent: true }` never gives up for want of tries, time or a network; the parked subscriptions stay as they are until the connection is back.
  - The socket pings the server (`keepAliveMs`, default 10 s) and, once the server has answered a ping, closes and reconnects an open socket silent for `deadAfterMs` (25 s) while the page is visible (`socketLooksDead`); `socket.probe()` asks for the same check from outside.
  - New client helpers: `retryWhilePassing` (ask for a token again through a deploy), `createPendingWrite` (a write shown at once and sent as the connection allows) and `createServerWatch` with `reloadDecision` (watch the app's health route and its build).

  Nothing breaks: the defaults are unchanged (`persistent: false`, a 10 s keepalive ping is new on sockets, graphql-ws answers it).

## 0.1.0

### Minor Changes

- 97a558f: New package: signed Hasura JWTs, the server client and GraphQL courier, schema index, hook helpers, the Apollo + graphql-ws user client with refresh-before-expiry, `WithHasura`, and the `kk-hasura sync` CLI that renders packages' SQL and metadata templates.

  Template variables are validated before rendering (identifiers, literals, integers; manifest `type`) and defaults may use other variables.

- 97a558f: Reconnect by itself before giving up. A dropped socket parks its subscriptions (Apollo keeps their data) and is tried again: nothing while the page is hidden, then a few tries with backoff over about fifteen seconds once it shows, fetching a fresh token first after a refusal (`TokenSource.refresh`). Only a failed round, an offline device or a token that cannot be had fires `onConnectionLost`. A return to the page reconnects an open socket that has been silent for 45 seconds. `WithHasura` takes `renderReconnecting`, keeps one cache across rebuilt clients, and presses the lost screen's button once by itself when the reader comes back. New: `createResilientSocket`, `browserPage`, and the pure rules (`nextLossStep`, `onReturnStep`, `isAuthClose`).
