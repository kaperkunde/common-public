---
"@kaperkunde/pcpgg-protocol": patch
"@kaperkunde/stats": patch
---

Per-address limits count an IPv6 client by its /64 network, as `@kaperkunde/security` does, so a client can no longer get around them by changing address within the /64 it holds. In `pcpgg-protocol` this is the relay's limit of 20 connection attempts a minute; in `stats` it is `visitorKey`, which the beacon handlers limit by, also with an app's own `clientIp`. An IPv4-mapped address counts as its IPv4 address. The visitor id that visits are recorded with is unchanged, so visitor counts stay as they were. Both packages now depend on `@kaperkunde/security`.
