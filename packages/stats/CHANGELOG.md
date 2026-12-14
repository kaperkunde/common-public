# @kaperkunde/stats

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
