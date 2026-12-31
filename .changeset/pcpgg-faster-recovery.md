---
"@kaperkunde/pcpgg-protocol": minor
---

A tunnel connection that dies without being closed is noticed within 20 seconds instead of 50, and both sides say how a connection ended.

- The connector pings every 5 seconds (was 25) and gives a connection up after three pings without a word back. A stall of up to 15 seconds never ends a connection, and neither does the connector's own process being held up.
- When a connector connects again, the relay ends the streams of the connection it replaces at once. They used to hang for up to 30 seconds, until the dead socket was closed. No request is replayed.
- New optional `onConnectionEnd` for the connector: `reason` (`closed`, `silent` or `timeout`), close code, `wasOnline`, `silentMs` and the number of open `streams`. The connector logs the same in one line.
- The relay's `tunnel.down` log event also has `reason`, `code`, `silentMs` and `streams`, and there is a new event, `tunnel.replaced`, with `silentMs` and `streams`. Neither side reports a key, a name, an address or any content.
- A connection for a port that is closed no longer raises an uncaught error in the connector's process.

The wire protocol stays as it is, so the two sides can be updated in any order.

**Migration:** nothing to do with the default settings. An app that sets the connector's `pingIntervalMs` itself: a silent connection is now given up after four intervals, not two, so halve the value to keep the same limit.
