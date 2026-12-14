---
"@kaperkunde/stats": patch
---

The tracker only sends events the Token Center takes. `country` is left out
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
