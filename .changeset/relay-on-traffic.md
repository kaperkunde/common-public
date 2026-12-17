---
"@kaperkunde/pcpgg-protocol": minor
---

`RelayOptions.onTraffic(deviceId, { toPcp, fromPcp })`, optional: called as
bytes pass through a device's tunnel, with how many moved since the last call
(`toPcp` from the outside client, `fromPcp` back). Counts only, never data, an
address or the name asked for; the app decides what to keep (pcp.gg adds them
up per name per day). It runs inline, adds no buffering, and an exception it
throws is ignored so it can never break a connection. Leaving it out behaves
exactly as before. No wire change: `PROTOCOL_VERSION` stays.
