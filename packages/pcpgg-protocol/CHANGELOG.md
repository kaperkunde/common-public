# @kaperkunde/pcpgg-protocol

## 0.3.0

### Minor Changes

- 6dbdda0: A tunnel connection that dies without being closed is noticed within 20 seconds instead of 50, and both sides say how a connection ended.

  - The connector pings every 5 seconds (was 25) and gives a connection up after three pings without a word back. A stall of up to 15 seconds never ends a connection, and neither does the connector's own process being held up.
  - When a connector connects again, the relay ends the streams of the connection it replaces at once. They used to hang for up to 30 seconds, until the dead socket was closed. No request is replayed.
  - New optional `onConnectionEnd` for the connector: `reason` (`closed`, `silent` or `timeout`), close code, `wasOnline`, `silentMs` and the number of open `streams`. The connector logs the same in one line.
  - The relay's `tunnel.down` log event also has `reason`, `code`, `silentMs` and `streams`, and there is a new event, `tunnel.replaced`, with `silentMs` and `streams`. Neither side reports a key, a name, an address or any content.
  - A connection for a port that is closed no longer raises an uncaught error in the connector's process.

  The wire protocol stays as it is, so the two sides can be updated in any order.

  **Migration:** nothing to do with the default settings. An app that sets the connector's `pingIntervalMs` itself: a silent connection is now given up after four intervals, not two, so halve the value to keep the same limit.

## 0.2.4

### Patch Changes

- 28e576d: The connector reconnects by itself after a connection that dies without being closed (packets lost, or the computer moved to another network). It used to wait for the socket's `close` event, which then never comes, and kept reporting `online`.

  - With the default settings it notices silence within 50 seconds (two ping intervals) and dials again about a second later.
  - An attempt that is not online within 20 seconds is given up and tried again.
  - Nothing a given-up socket still sends or reports touches the connection that took its place.
  - `stop()` finishes within 3 seconds, also on a dead connection.

  The wire protocol, the relay and the options stay as they are. Apps change nothing.

## 0.2.3

### Patch Changes

- a5ae11f: `engines.node` is `>=24`: the oldest Node the packages run on, not the one they are developed with.
- Updated dependencies [a5ae11f]
- Updated dependencies [a5ae11f]
  - @kaperkunde/security@0.7.0

## 0.2.2

### Patch Changes

- e29779e: The types now say that a tunnel frame is a `Uint8Array` over a plain `ArrayBuffer` (`encodeFrame`'s result and what `Transport.send` receives), which TypeScript 7 needs to pass it to a `WebSocket`. Nothing changes at run time, and apps change nothing.

## 0.2.1

### Patch Changes

- 268c66c: Per-address limits count an IPv6 client by its /64 network, as `@kaperkunde/security` does, so a client can no longer get around them by changing address within the /64 it holds. In `pcpgg-protocol` this is the relay's limit of 20 connection attempts a minute; in `stats` it is `visitorKey`, which the beacon handlers limit by, also with an app's own `clientIp`. An IPv4-mapped address counts as its IPv4 address. Both packages now depend on `@kaperkunde/security`.

  `stats` also makes the recorded visitor id from the /64, so an IPv6 visitor whose address changes during the day counts once. Visitor counts can drop a little: people who share a /64 count as one visitor, as people behind one IPv4 address already do.

  **Migration:** nothing to do. On the day of the upgrade an IPv6 visitor may count twice, once under the old id and once under the new. IPv4 visitor ids stay the same.

## 0.2.0

### Minor Changes

- bbb5eff: `RelayOptions.onTraffic(deviceId, { toPcp, fromPcp })`, optional: called as
  bytes pass through a device's tunnel, with how many moved since the last call
  (`toPcp` from the outside client, `fromPcp` back). Counts only, never data, an
  address or the name asked for; the app decides what to keep (pcp.gg adds them
  up per name per day). It runs inline, adds no buffering, and an exception it
  throws is ignored so it can never break a connection. Leaving it out behaves
  exactly as before. No wire change: `PROTOCOL_VERSION` stays.

## 0.1.2

### Patch Changes

- 40d4cc2: Published through npm trusted publishing (OIDC) from the release workflow, with no npm token. No code changes.

## 0.1.1

### Patch Changes

- b03b4af: Every export now has a `default` condition beside `import`, so the packages also resolve from CommonJS: a `playwright.config.ts` in an app without `"type": "module"`, or a `next.config` that Next compiles to CommonJS. Node 24 `require()`s the ES module directly, so no second build is shipped.

## 0.1.0

### Minor Changes

- bff554e: First release: pcp.gg's tunnel protocol (frames, mux, control), the connector PCP embeds (targets may be functions), and the relay with its Directory interface.
