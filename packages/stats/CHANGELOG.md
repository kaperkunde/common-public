# @kaperkunde/stats

## 0.1.1

### Patch Changes

- ac034fb: Do Not Track is honoured on every signal: the client now reads `navigator.doNotTrack`, `navigator.msDoNotTrack` and `window.doNotTrack` each on its own (a browser answering "unspecified" on one no longer hides a "1" on another) as well as `navigator.globalPrivacyControl`, and tests pin `DNT: 1` and `Sec-GPC: 1` on the server for the beacon handlers and the server-side `pageview`, `event` and `funnelStep`.
- 1544613: The client keeps nothing on the visitor's device: no cookie, no `localStorage`, no `sessionStorage` and no IndexedDB. The journey id and the first touch now live in memory for the life of the page (a test fails if any entry touches storage). Funnels join a visitor's steps across page loads by the daily hashed visitor id in `createStatsStore().funnel` and `rollup`, using the journey only for an event with no visitor. A page reached from another page of the same site is no longer a landing; `adoptJourney` is accepted and ignored. The API stays backward compatible.

## 0.1.0

### Minor Changes

- 44edaa4: New package: cookie-free visit statistics. `.` has the funnel maths, source, path and user-agent helpers; `./server` the tracker (`createStats`, `beaconHandler`, `nodeBeaconHandler`); `./client` the browser beacon; `./clickhouse` the store the Token Center keeps them in; `./ghost` a reader for a Ghost blog's own stats; `./react` the charts; `./testing` a stand-in for the center's two statistics routes.
