# @kaperkunde/stats

## 0.2.1

### Patch Changes

- a5ae11f: `engines.node` is `>=24`: the oldest Node the packages run on, not the one they are developed with.
- Updated dependencies [a5ae11f]
- Updated dependencies [a5ae11f]
  - @kaperkunde/security@0.7.0

## 0.2.0

### Minor Changes

- 268c66c: Per-address limits count an IPv6 client by its /64 network, as `@kaperkunde/security` does, so a client can no longer get around them by changing address within the /64 it holds. In `pcpgg-protocol` this is the relay's limit of 20 connection attempts a minute; in `stats` it is `visitorKey`, which the beacon handlers limit by, also with an app's own `clientIp`. An IPv4-mapped address counts as its IPv4 address. Both packages now depend on `@kaperkunde/security`.

  `stats` also makes the recorded visitor id from the /64, so an IPv6 visitor whose address changes during the day counts once. Visitor counts can drop a little: people who share a /64 count as one visitor, as people behind one IPv4 address already do.

  **Migration:** nothing to do. On the day of the upgrade an IPv6 visitor may count twice, once under the old id and once under the new. IPv4 visitor ids stay the same.

### Patch Changes

- fb1f25e: `syncConfig` declares a funnel's filters in the form the Token Center takes
  (`equals`, one value to keep). They were sent as the app wrote them, and the
  center refused the whole declaration for it, so an app with any filter had no
  funnel and no pages on the dashboard.

  A filter with `include` and one value is sent as it is meant. One with
  `exclude`, or with several values, has no form at the center: it is left out,
  reported to `onError`, and the funnel is declared without it. To get such a
  filter back, name the value to keep: `include: ["new"]` in place of
  `exclude: ["existing"]`.

  `StatsConfigRequest` and `StatsConfigView` carry the new wire types
  `StatsFunnelDefinition` and `StatsFunnelFilter`, and the test sink answers 400
  to a filter the center would refuse.

## 0.1.2

### Patch Changes

- 7c59b9a: The tracker only sends events the Token Center takes. `country` is left out
  when neither the CDN nor the app's lookup could tell (it was sent as `""`, which
  centers before kaperkunde/tokens#20 dropped as invalid), and a lookup's `XX` or
  `T1` counts as unknown, as the CDN headers already did. A journey id that is not
  hex and dashes (8 to 40) is left out instead of failing the event; an
  attribute's value is cut to 64 characters (was 200); a host or referring host
  over 253 characters is not sent; and `funnelStep` records nothing for a funnel
  key outside `[a-z0-9_-]{1,40}`, which `defineFunnel` now refuses too (the center
  has always refused such a key and every step under it).

  New: `statsEventProblem(event)` says why the center would drop an event, with the
  patterns and limits it uses (`FUNNEL_KEY_PATTERN`, `JOURNEY_PATTERN`,
  `VISITOR_PATTERN`, `COUNTRY_PATTERN`, `ATTR_KEY_PATTERN`, `MAX_HOST`, `MAX_UTM`,
  `MAX_UA_PART`, `MAX_ATTR_VALUE`). The test sink drops and counts such events as
  `invalid`, as the center does. `StatsEvent.country` was already optional; readers
  take `""` and absent alike as unknown.

## 0.1.1

### Patch Changes

- ac034fb: Do Not Track is honoured on every signal: the client now reads `navigator.doNotTrack`, `navigator.msDoNotTrack` and `window.doNotTrack` each on its own (a browser answering "unspecified" on one no longer hides a "1" on another) as well as `navigator.globalPrivacyControl`, and tests pin `DNT: 1` and `Sec-GPC: 1` on the server for the beacon handlers and the server-side `pageview`, `event` and `funnelStep`.
- 1544613: The client keeps nothing on the visitor's device: no cookie, no `localStorage`, no `sessionStorage` and no IndexedDB. The journey id and the first touch now live in memory for the life of the page (a test fails if any entry touches storage). Funnels join a visitor's steps across page loads by the daily hashed visitor id in `createStatsStore().funnel` and `rollup`, using the journey only for an event with no visitor. A page reached from another page of the same site is no longer a landing; `adoptJourney` is accepted and ignored. The API stays backward compatible.

## 0.1.0

### Minor Changes

- 44edaa4: New package: cookie-free visit statistics. `.` has the funnel maths, source, path and user-agent helpers; `./server` the tracker (`createStats`, `beaconHandler`, `nodeBeaconHandler`); `./client` the browser beacon; `./clickhouse` the store the Token Center keeps them in; `./ghost` a reader for a Ghost blog's own stats; `./react` the charts; `./testing` a stand-in for the center's two statistics routes.
