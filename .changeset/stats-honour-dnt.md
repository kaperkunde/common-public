---
"@kaperkunde/stats": patch
---

Do Not Track is honoured on every signal: the client now reads `navigator.doNotTrack`, `navigator.msDoNotTrack` and `window.doNotTrack` each on its own (a browser answering "unspecified" on one no longer hides a "1" on another) as well as `navigator.globalPrivacyControl`, and tests pin `DNT: 1` and `Sec-GPC: 1` on the server for the beacon handlers and the server-side `pageview`, `event` and `funnelStep`.
