---
"@kaperkunde/security": minor
---

`clientIpFromHeaders` and `resolveClientIp` now key an IPv6 client by its /64 network (`2001:db8::1` and `2001:db8::2` both give `2001:db8::`) instead of its full address, so a client can no longer get around a per-IP limit by rotating through the /64 it holds. This covers X-Forwarded-For, X-Real-IP and the peer. A new `ipv6Prefix` option (1 to 128, 64 by default) sets another size. IPv4-mapped addresses are IPv4 in every spelling, `::ffff:102:304` included, and `::1` stays itself.

**Migration:** rate limits need nothing. An app that uses the result as the client's exact address (in a log, say) now gets the network for IPv6; it passes `ipv6Prefix: 128` to keep the full address there.
