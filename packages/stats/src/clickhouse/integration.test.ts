import { randomBytes } from "node:crypto"

import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { defineFunnel } from "../index"
import type { StatsEvent } from "../core/types"
import { createStatsStore, TOP_KEYS, type StatsStore } from "./index"

const url = process.env.STATS_TEST_CLICKHOUSE_URL

const signup = defineFunnel({
  key: "signup",
  name: "Sign-up",
  steps: [
    { event: "landing", label: "Landing" },
    { event: "email", label: "Email" },
    { event: "account", label: "Account" },
  ],
  breakdowns: ["user_type"],
  filters: [
    { key: "new", label: "New only", attr: "user_type", exclude: ["existing"] },
  ],
})

const NOW = new Date("2026-12-05T12:00:00.000Z")
const database = `kk_stats_test_${randomBytes(4).toString("hex")}`

const view = (
  visitor: string,
  path: string,
  at: string,
  over: Partial<StatsEvent> = {},
): StatsEvent => ({
  host: "plek.je",
  kind: "pageview",
  path,
  visitor,
  ts: at,
  country: "NL",
  device: "desktop",
  ...over,
})

describe.skipIf(!url)("the store against ClickHouse", () => {
  let store: StatsStore

  beforeAll(async () => {
    store = createStatsStore({
      url: url!,
      username: process.env.STATS_TEST_CLICKHOUSE_USER,
      password: process.env.STATS_TEST_CLICKHOUSE_PASSWORD,
      database,
      now: () => NOW,
    })
    await store.ensureSchema()
  })

  afterAll(async () => {
    if (store) {
      // Drop the scratch database through a store-less command.
      const { createClient } = await import("@clickhouse/client")
      const raw = createClient({
        url: url!,
        username: process.env.STATS_TEST_CLICKHOUSE_USER ?? "default",
        password: process.env.STATS_TEST_CLICKHOUSE_PASSWORD ?? "",
      })
      await raw.command({ query: `DROP DATABASE IF EXISTS ${database}` })
      await raw.close()
      await store.close()
    }
  })

  it("applies the schema once and answers its version", async () => {
    expect(await store.ensureSchema()).toEqual({ version: 1, applied: [] })
    expect(await store.health()).toMatchObject({ ok: true, schemaVersion: 1 })
  })

  it("rolls events up into daily rows, idempotently", async () => {
    await store.insert("plekje", [
      // A visits twice today and bounces nowhere; B once (a bounce); two with no visitor id.
      view("aaaa", "/", "2026-12-05T10:00:00.000Z", {
        referrerHost: "google.nl",
      }),
      view("aaaa", "/features", "2026-12-05T10:02:00.000Z", { entry: false }),
      view("bbbb", "/", "2026-12-05T11:00:00.000Z", { country: "BE" }),
      view("", "/", "2026-12-05T11:30:00.000Z"),
      view("", "/features", "2026-12-05T11:31:00.000Z", { ref: "REF-1" }),
      // Yesterday.
      view("aaaa", "/", "2026-12-04T09:00:00.000Z"),
      // A custom event is not a page view.
      {
        host: "plek.je",
        kind: "event",
        name: "cta",
        path: "/",
        visitor: "aaaa",
        ts: "2026-12-05T10:01:00.000Z",
      },
    ])
    const first = await store.rollup()
    const second = await store.rollup()
    expect(second.version).toBeGreaterThan(first.version)

    const today = { from: "2026-12-05", to: "2026-12-05" }
    const s = await store.summary({ site: "plekje", ...today })
    expect(s.visitors).toBe(4) // aaaa, bbbb and two anonymous
    expect(s.pageviews).toBe(5)
    expect(s.bounceRate).toBeCloseTo(3 / 4) // bbbb and both anonymous
    expect(s.avgDurationSec).toBeCloseTo(120 / 4)

    const series = await store.series({
      site: "plekje",
      from: "2026-12-03",
      to: "2026-12-05",
    })
    expect(series.map((p) => p.visitors)).toEqual([0, 1, 4])

    const pages = await store.top({ site: "plekje", dim: "page", ...today })
    expect(pages[0]).toMatchObject({ key: "/", visitors: 3, pageviews: 3 })
    const lead = await store.top({
      site: "plekje",
      dim: "page",
      leadPatterns: ["/features"],
      ...today,
    })
    expect(lead.map((r) => r.key)).toEqual(["/features"])
    const sources = await store.top({ dim: "source", ...today })
    expect(sources.find((r) => r.key === "google")?.visitors).toBe(1)
    expect(sources.find((r) => r.key === "direct")?.visitors).toBe(3)
    const countries = await store.top({ dim: "country", ...today })
    expect(countries.find((r) => r.key === "BE")?.visitors).toBe(1)

    const all = await store.sitesSummary({
      from: "2026-12-04",
      to: "2026-12-05",
    })
    expect(all).toHaveLength(1)
    expect(all[0]).toMatchObject({ site: "plekje", visitors: 5 })
    const by = await store.seriesBySite({
      sites: ["plekje"],
      from: "2026-12-04",
      to: "2026-12-05",
    })
    expect(by.plekje!.map((p) => p.visitors)).toEqual([1, 4])
  })

  it("keeps the top keys and sums the rest as (other)", async () => {
    const events = Array.from({ length: TOP_KEYS + 5 }, (_, i) =>
      view(`v${i}`, `/many/${i}`, "2026-12-05T08:00:00.000Z"),
    )
    await store.insert("busy", events)
    await store.rollup()
    const rows = await store.top({
      site: "busy",
      dim: "page",
      limit: 1500,
      from: "2026-12-05",
      to: "2026-12-05",
    })
    expect(rows).toHaveLength(1001)
    const other = await store.top({
      site: "busy",
      dim: "page",
      limit: 1500,
      from: "2026-12-05",
      to: "2026-12-05",
      leadPatterns: ["/many/*"],
    })
    expect(other.length).toBeLessThanOrEqual(1000)
    const all = await store.top({
      site: "busy",
      dim: "page",
      limit: 1500,
      from: "2026-12-05",
      to: "2026-12-05",
    })
    expect(all.at(-1)?.key).toBe("(other)")
    expect(all.at(-1)?.visitors).toBe(5)
  })

  it("reads a funnel by furthest step, with a missed middle step, a group and a filter", async () => {
    const step = (
      journey: string,
      name: string,
      at: string,
      over: Partial<StatsEvent> = {},
    ): StatsEvent => ({
      host: "plek.je",
      kind: "event",
      name,
      funnel: "signup",
      step: name,
      path: "/register",
      visitor: "",
      journey,
      ts: at,
      country: "NL",
      ...over,
    })
    await store.insert("plekje", [
      // j1 goes all the way, but never sent "email".
      step("j1", "landing", "2026-12-05T09:00:00.000Z", {
        referrerHost: "news.example.org",
      }),
      step("j1", "account", "2026-12-05T09:05:00.000Z", {
        attrs: { user_type: "new" },
      }),
      // j2 stops after the email.
      step("j2", "landing", "2026-12-05T09:00:00.000Z"),
      step("j2", "email", "2026-12-05T09:01:00.000Z", {
        attrs: { user_type: "existing" },
      }),
      // j3 only lands.
      step("j3", "landing", "2026-12-05T09:00:00.000Z", { country: "BE" }),
      // The journeys' first page views, which is where "direct" is known.
      view("", "/register", "2026-12-05T08:59:00.000Z", { journey: "j2" }),
      view("", "/register", "2026-12-05T08:59:00.000Z", { journey: "j3" }),
    ])
    await store.rollup({ funnels: [{ site: "plekje", funnel: signup }] })

    const range = {
      site: "plekje",
      funnel: signup,
      from: "2026-12-05",
      to: "2026-12-05",
    }
    const steps = await store.funnel({ ...range, groupBy: "source" })
    expect(steps.map((s) => s.count)).toEqual([3, 2, 1])
    expect(steps[0]!.segments!.map((s) => s.label).sort()).toEqual([
      "direct",
      "news.example.org",
    ])

    const byType = await store.funnel({ ...range, groupBy: "user_type" })
    expect(byType[2]!.segments).toEqual([{ label: "new", count: 1 }])
    const newOnly = await store.funnel({ ...range, filters: ["new"] })
    expect(newOnly.map((s) => s.count)).toEqual([2, 1, 1])

    // Beyond the raw cutoff the funnel comes from the daily rows the rollup kept.
    const old = createStatsStore({
      url: url!,
      username: process.env.STATS_TEST_CLICKHOUSE_USER,
      password: process.env.STATS_TEST_CLICKHOUSE_PASSWORD,
      database,
      now: () => new Date("2028-06-01T00:00:00Z"),
    })
    const aged = await old.funnel({
      site: "plekje",
      funnel: signup,
      from: "2026-12-05",
      to: "2026-12-05",
    })
    expect(aged.map((s) => s.count)).toEqual([3, 2, 1])
    await old.close()
  })

  it("joins one visitor's steps across page loads when the client sent a different journey each time", async () => {
    const step = (name: string, journey: string, at: string): StatsEvent => ({
      host: "plek.je",
      kind: "event",
      name,
      funnel: "signup",
      step: name,
      path: "/register",
      visitor: "abcdef0123456789",
      journey,
      ts: at,
      country: "NL",
    })
    await store.insert("joined", [
      step("landing", "page-1", "2026-12-05T10:00:00.000Z"),
      step("email", "page-2", "2026-12-05T10:01:00.000Z"),
      step("account", "page-3", "2026-12-05T10:02:00.000Z"),
    ])
    const steps = await store.funnel({
      site: "joined",
      funnel: signup,
      from: "2026-12-05",
      to: "2026-12-05",
    })
    expect(steps.map((s) => s.count)).toEqual([1, 1, 1])
  })

  it("forgets a referral code in the events and the daily rows", async () => {
    const day = { from: "2026-12-05", to: "2026-12-05" }
    expect(
      (await store.top({ site: "plekje", dim: "ref", ...day })).map(
        (r) => r.key,
      ),
    ).toEqual(["REF-1"])
    await store.forgetRefs(["ref-1"], { wait: true })
    expect(await store.top({ site: "plekje", dim: "ref", ...day })).toEqual([])
    // The visit stays in the totals, credited to no one.
    await store.rollup()
    expect(await store.top({ site: "plekje", dim: "ref", ...day })).toEqual([])
    expect((await store.summary({ site: "plekje", ...day })).pageviews).toBe(7)
  })

  it("takes numbers that arrive already counted, and replaces them", async () => {
    const day = "2026-12-03"
    await store.writeDaily({
      site: "blog",
      day,
      summary: { visitors: 10, pageviews: 14, bounces: 5, durationSec: 600 },
      dims: [
        {
          dim: "page",
          key: "/hello/",
          extra: "post-1",
          visitors: 7,
          pageviews: 8,
        },
      ],
    })
    await store.writeDaily({
      site: "blog",
      day,
      summary: { visitors: 12, pageviews: 14, bounces: 6, durationSec: 600 },
    })
    const s = await store.summary({ site: "blog", from: day, to: day })
    expect(s.visitors).toBe(12)
    const pages = await store.top({
      site: "blog",
      dim: "page",
      from: day,
      to: day,
    })
    expect(pages).toEqual([
      { key: "/hello/", extra: "post-1", visitors: 7, pageviews: 8 },
    ])
  })
})
