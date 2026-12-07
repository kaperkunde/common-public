---
"@kaperkunde/stats": patch
---

The client keeps nothing on the visitor's device: no cookie, no `localStorage`, no `sessionStorage` and no IndexedDB. The journey id and the first touch now live in memory for the life of the page (a test fails if any entry touches storage). Funnels join a visitor's steps across page loads by the daily hashed visitor id in `createStatsStore().funnel` and `rollup`, using the journey only for an event with no visitor. A page reached from another page of the same site is no longer a landing; `adoptJourney` is accepted and ignored. The API stays backward compatible.
