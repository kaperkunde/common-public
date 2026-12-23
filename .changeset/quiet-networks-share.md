---
"@kaperkunde/pcpgg-protocol": patch
"@kaperkunde/stats": minor
---

Per-address limits count an IPv6 client by its /64 network, as `@kaperkunde/security` does, so a client can no longer get around them by changing address within the /64 it holds. In `pcpgg-protocol` this is the relay's limit of 20 connection attempts a minute; in `stats` it is `visitorKey`, which the beacon handlers limit by, also with an app's own `clientIp`. An IPv4-mapped address counts as its IPv4 address. Both packages now depend on `@kaperkunde/security`.

`stats` also makes the recorded visitor id from the /64, so an IPv6 visitor whose address changes during the day counts once. Visitor counts can drop a little: people who share a /64 count as one visitor, as people behind one IPv4 address already do.

**Migration:** nothing to do. On the day of the upgrade an IPv6 visitor may count twice, once under the old id and once under the new. IPv4 visitor ids stay the same.
