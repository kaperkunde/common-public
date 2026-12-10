---
"@kaperkunde/hasura": minor
---

Keep a long-lived client connected through dead zones and deploys, and notice a socket that died silently.

- `reconnect: { persistent: true }` never gives up for want of tries, time or a network; the parked subscriptions stay as they are until the connection is back.
- The socket pings the server (`keepAliveMs`, default 10 s) and, once the server has answered a ping, closes and reconnects an open socket silent for `deadAfterMs` (25 s) while the page is visible (`socketLooksDead`); `socket.probe()` asks for the same check from outside.
- New client helpers: `retryWhilePassing` (ask for a token again through a deploy), `createPendingWrite` (a write shown at once and sent as the connection allows) and `createServerWatch` with `reloadDecision` (watch the app's health route and its build).

Nothing breaks: the defaults are unchanged (`persistent: false`, a 10 s keepalive ping is new on sockets, graphql-ws answers it).
