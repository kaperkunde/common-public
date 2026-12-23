# @kaperkunde/stats

Cookie-free visit statistics for Kaperkunde's sites, in one package: the
**tracker** an app runs, the **store** the Token Center keeps the numbers in,
a **reader** for a Ghost blog's own stats, and the **charts** that draw them.
Nothing here names a host, a key or an app: all of it is passed in.

An app records visits and sends them, server to server, to the Token Center
(`POST /api/v1/stats/events`, with the app's key). The center writes them to
one ClickHouse, rolls them up into daily tables and draws the admin page. An
app never connects to ClickHouse.

| Entry                          | What                                                                                                                                                                                                        |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@kaperkunde/stats`            | Pure and client-safe: the wire types, `statsEventProblem`, `defineFunnel`, `buildFunnel`, `furthestStep`, `canonicalSource`, `sourceOf`, `isBot`, `deviceOf`, `browserOf`, `osOf`, `cleanPath`, `matchPage` |
| `@kaperkunde/stats/server`     | `createStats`, `beaconHandler` (fetch `Request` to `Response`), `nodeBeaconHandler` (`(req, res)`), `visitorId`                                                                                             |
| `@kaperkunde/stats/client`     | `"use client"`: `<StatsBeacon>`, `trackStep`, `track`, `journeyId`                                                                                                                                          |
| `@kaperkunde/stats/react`      | `FunnelChart`, `TrendChart`, `BarList`: inline SVG, CSS variables, no chart dependency                                                                                                                      |
| `@kaperkunde/stats/clickhouse` | `createStatsStore`: `ensureSchema`, `insert`, `rollup`, `writeDaily`, `summary`, `series`, `top`, `funnel`, `forgetRefs`, `health` (optional peer `@clickhouse/client`)                                     |
| `@kaperkunde/stats/ghost`      | `ghostStats`: a blog's own `kpis`, `topPages`, `topSources`, `topLocations`, `topDevices`, read with a token fixed to that blog                                                                             |
| `@kaperkunde/stats/testing`    | `startStatsSink` and the `stats-sink` command: a stand-in for the center's two statistics routes, for an app's tests                                                                                        |

Peers: `react` ^19 for `/client` and `/react`; `@clickhouse/client` ^1 for
`/clickhouse` only. Both are optional.

## What is recorded, and what never is

A visit is: the host, the page (no query string), a visitor number, how the
visit began (referring site, campaign tags, an invite or referral code), an
approximate country, a device class, browser and system names, and the
funnel step or event it was. **No cookie. No raw IP address and no user agent
leave the app. No user id exists in the data.**

- **The visitor number** is the first 16 hex characters of an HMAC over the UTC
  day and the IP address (for IPv6 its /64 network, since one device changes
  address within it), keyed with the app's own secret. It means nothing
  outside its day, so a range counts a returning visitor once per day. Without
  a secret (or an address) it is empty, never a guessable value.
- **Do Not Track and Global Privacy Control** record nothing: the server checks
  `DNT: 1` and `Sec-GPC: 1`, the browser checks `navigator.doNotTrack` and
  `navigator.globalPrivacyControl`.
- **Not a visit:** robots and scripts (and a request with no user agent),
  prefetches (`Purpose`/`Sec-Purpose: prefetch`, `next-router-prefetch`),
  non-GET page requests, and anything on the `ignore` list. A headless browser
  is not listed as a robot, so an end-to-end suite is recorded unless it says
  otherwise.
- **Query strings** are dropped from the path after `utm_*` and the ref
  parameters are read. A same-site referrer is not a source, and a click inside
  the site is `entry: false`, so it is not counted as "direct".
- **The browser keeps nothing**: no cookie, no `localStorage`, no
  `sessionStorage`, no IndexedDB (a test fails if any entry touches one). The
  journey id and how the page began live in memory for the life of the page, so a
  full page load starts again. A funnel's steps across page loads are joined on
  the server side of the store by the day's hashed visitor id, with the journey
  standing in only for a visitor the app could not name. A page reached from
  another page of the same site is not a landing.

## The tracker

```ts
// lib/stats.ts
import { defineFunnel } from "@kaperkunde/stats"
import { createStats } from "@kaperkunde/stats/server"

export const signup = defineFunnel({
  key: "signup",
  name: "Sign-up",
  steps: [
    { event: "landing", label: "Landing" },
    { event: "email", label: "Email entered" },
    { event: "account", label: "Account created" },
  ],
  breakdowns: ["user_type"],
  filters: [
    {
      key: "new",
      label: "New accounts only",
      attr: "user_type",
      include: ["new"],
    },
  ],
})

export const stats = createStats({
  centerUrl: process.env.TOKENS_URL,
  appKey: process.env.TOKENS_APP_KEY,
  hmacSecret: process.env.STATS_HMAC_SECRET,
  ignore: ["/admin/*", "/api/*", "/account/*"],
  funnels: [signup],
  events: ["cta_click"], // custom names the beacon may record
  pages: { home: ["/"], lead: ["/features"], ignore: [] },
  refParams: ["ref", "invite"],
  // country: (headers) => lookup(clientIp(headers)),   // when no CDN header says
})
```

Without `centerUrl` or `appKey` every call is a no-op. Nothing here throws into
a request: events are batched in memory (`flushMs`, `maxBatch`), sent with one
retry, and dropped with a call to `onError` if the center cannot be reached.

Every event it builds is one the center takes (`statsEventProblem` in
`@kaperkunde/stats` says why one would not be): an optional field it cannot
fill well is left out rather than sent empty or malformed. A country nobody
could tell is no `country` at all, a journey id that is not hex and dashes
(8 to 40) is left out, an attribute's value is cut to 64 characters, and a
step of a funnel whose key is not `[a-z0-9_-]{1,40}` is not recorded.

- `stats.pageview(headers, { path, query?, referrer?, entry? })`, `stats.event(headers, name, …)`,
  `stats.funnelStep(headers, funnel, step, { journey, attrs })`: for server code. Hand
  `funnelStep` the browser's `journeyId()` to join the steps the server records to the ones
  the page did; across page loads the store joins them by visitor.
- `stats.syncConfig()`: declares the funnels and pages to the center
  (`PUT /api/v1/stats/config`), idempotently. Call it at boot. The center keeps a funnel's
  filter as the one value it lets through, so declare it with `include` and one value. A
  filter with `exclude`, or with several values, is left out of the declaration and reported
  to `onError`; the funnel itself is still declared.
- `stats.flush()`: before a process ends.

### The beacon route

```ts
// app/api/stats/route.ts  (app router)
import { beaconHandler } from "@kaperkunde/stats/server"
import { stats } from "@/lib/stats"

export const POST = beaconHandler(stats)
```

```ts
// pages/api/stats.ts  (pages router)
import { nodeBeaconHandler } from "@kaperkunde/stats/server"
import { stats } from "@/lib/stats"

export default nodeBeaconHandler(stats)
```

The body is at most 4 KB of JSON; only declared funnel steps and event names are
recorded; values are cut; each visitor may send 60 a minute, an IPv6 one counted by
their /64 network (`{ limit }`, or `{ rateLimit }` to replace the in-memory
limiter); the answer is always 204.

### In the browser

```tsx
"use client"
import { usePathname } from "next/navigation"
import { StatsBeacon } from "@kaperkunde/stats/client"

export function Beacon() {
  return (
    <StatsBeacon
      path={usePathname()}
      funnel={{ key: "signup", step: "landing" }}
    />
  )
}
// later, after each success:
//   trackStep("signup", "account", { user_type: "new" })
//   track("cta_click", { label: "hero" })
```

`<StatsBeacon>` sends a page view on mount and on every change of `path` (a
pages-router app passes `router.asPath`). A landing carries
how the visit began. `funnel` records a step once per page load. `adoptJourney`
is ignored (nothing is read from the device) and kept only so older callers compile.

## Funnels

`buildFunnel(rows, def, { groupBy, filters })` takes journeys grouped by how far
they got (`FunnelRow`) and answers each step's count, share of the first step,
share of the previous and the drop-off, split by `source`, `country` or a declared
attribute, with the long tail folded into "other". A journey counts at every step up
to the furthest it reached, so a lost beacon in the middle does not delete it.
A filter keeps journeys that never said what the attribute was.

## The store

```ts
import { createStatsStore } from "@kaperkunde/stats/clickhouse"

const store = createStatsStore({
  url,
  username,
  password,
  database: "kk_stats",
})
await store.ensureSchema() // versioned, idempotent
await store.insert("my-site", events)
await store.rollup({ funnels: [{ site: "my-site", funnel: signup }] }) // every ten minutes
await store.summary({ site: "my-site", from: "2026-12-01", to: "2026-12-07" })
```

| Table            | Kept                                                                                                                    |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `events`         | Raw rows, 14 months (a TTL), partitioned by month                                                                       |
| `daily_site`     | Visitors, pageviews, bounces, duration per site and day, **for good**                                                   |
| `daily_dim`      | Per page, source, country, device, browser, OS, ref and campaign: top 1000 keys a day, the rest `(other)`, **for good** |
| `daily_funnel`   | Journeys by furthest step, source and country, **for good**                                                             |
| `schema_version` | The versions applied                                                                                                    |

`rollup` rewrites today and yesterday (and a funnel's last seven days) from the
events, with a newer `version` each time, so it is idempotent and a missed run costs
nothing. Reads use `FINAL`. A key that falls out of a day's top 1000 between two runs
can linger until that day's rows are replaced. Daily rows name nobody;
`forgetRefs(codes)` blanks a code in the events and deletes it from the daily rows, so
the visits stay in the totals, credited to no one. `writeDaily` takes numbers that
arrive already counted (a Ghost blog's). Every value is a query parameter; identifiers
come from fixed lists.

The schema is forward-only: a change is the next version in `migrations()`, never an
edit of one that shipped. The daily tables are not backed up by ClickHouse itself.

`STATS_TEST_CLICKHOUSE_URL` (with `STATS_TEST_CLICKHOUSE_USER` and
`STATS_TEST_CLICKHOUSE_PASSWORD`) turns on this package's integration suite, which
makes and drops a database of its own.

## Ghost

```ts
import { ghostStats } from "@kaperkunde/stats/ghost"

const blog = ghostStats({
  baseUrl,
  siteUuid,
  workspaceId,
  key,
  fetch: publicFetch,
})
const days = await blog.kpis({ from: "2026-12-01", to: "2026-12-03" })
```

The token is HS256 over the workspace, an hour's expiry and one scope per pipe,
each fixed to the blog's `site_uuid`: the key reads that one blog and nothing else.
Answers are bounded (2 MB) and read against the Tinybird envelope; redirects are not
followed; an error never holds the key. Pass `fetch` to go through a public-address
fetch. A blog without the device pipe answers an empty list.

## Charts

`FunnelChart`, `TrendChart` and `BarList` draw with inline SVG and no dependency. Colours
are CSS variables with a validated default palette (eight categorical slots,
checked in light and dark) and follow `prefers-color-scheme` and `data-theme`; set
`--kks-text`, `--kks-muted`, `--kks-track`, `--kks-grid`, `--kks-surface` or
`--kks-series-1` to `--kks-series-8` on a parent to take over. Each has a table of
the same numbers behind a disclosure.

## Tests

```ts
import { startStatsSink } from "@kaperkunde/stats/testing"

const sink = await startStatsSink({ port: 4101 })
// point TOKENS_URL at sink.url, then:
const events = await sink.waitForEvents(1)
```

`npx stats-sink --port=4101` starts it for a Playwright `webServer`; `GET /stub/stats`
answers `{ events, config }`. An event the center would drop as `invalid` is dropped
and counted here too, so a test sees it go missing, and a declaration with a filter the
center would refuse is answered 400. `@kaperkunde/tokens`' stand-in center takes the same two
routes.
