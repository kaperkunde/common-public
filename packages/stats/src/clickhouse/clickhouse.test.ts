import { describe, expect, it } from "vitest"

import { defineFunnel } from "../index"
import type { StatsEvent } from "../core/types"
import {
  bucketStarts,
  createStatsStore,
  previousRange,
  rowFromEvent,
  type ClickHouseLike,
} from "./index"

type Call = {
  kind: "command" | "query" | "insert"
  query?: string
  params?: Record<string, unknown>
  table?: string
  values?: unknown[]
}

function fake(answers: Array<unknown[]> = []) {
  const calls: Call[] = []
  const client: ClickHouseLike = {
    async command(p) {
      calls.push({ kind: "command", query: p.query, params: p.query_params })
    },
    async query(p) {
      calls.push({ kind: "query", query: p.query, params: p.query_params })
      const rows = answers.shift() ?? []
      return { json: async <T>() => rows as T[] }
    },
    async insert(p) {
      calls.push({ kind: "insert", table: p.table, values: p.values })
    },
    async close() {},
  }
  return { calls, client }
}

const event = (over: Partial<StatsEvent> = {}): StatsEvent => ({
  host: "plek.je",
  kind: "pageview",
  path: "/",
  visitor: "abc",
  ...over,
})

describe("rowFromEvent", () => {
  it("canonicalises the source: a page view with nothing is direct", () => {
    expect(rowFromEvent("plekje", event()).source).toBe("direct")
    expect(
      rowFromEvent("plekje", event({ referrerHost: "l.facebook.com" })).source,
    ).toBe("facebook")
    expect(
      rowFromEvent(
        "plekje",
        event({ utmSource: "News", referrerHost: "x.test" }),
      ).source,
    ).toBe("news")
  })

  it("leaves an event's source empty when it knew nothing, so its journey takes another's", () => {
    expect(
      rowFromEvent("plekje", event({ kind: "event", name: "x" })).source,
    ).toBe("")
    expect(
      rowFromEvent(
        "plekje",
        event({ kind: "event", referrerHost: "reddit.com" }),
      ).source,
    ).toBe("reddit")
  })

  it("keeps the time the app gave, else arrival", () => {
    const at = new Date("2026-12-05T10:00:00.123Z")
    expect(
      rowFromEvent("s", event({ ts: "2026-01-02T03:04:05.678Z" }), at).ts,
    ).toBe("2026-01-02 03:04:05.678")
    expect(rowFromEvent("s", event(), at).ts).toBe("2026-12-05 10:00:00.123")
  })

  it("carries no field that names a person", () => {
    const row = rowFromEvent("s", event({ attrs: { user_type: "new" } }))
    expect(Object.keys(row)).not.toContain("user_id")
    expect(Object.keys(row)).not.toContain("ip")
    expect(row.attrs).toEqual({ user_type: "new" })
  })
})

describe("days", () => {
  it("gives the range before, of the same length", () => {
    expect(previousRange({ from: "2026-12-01", to: "2026-12-07" })).toEqual({
      from: "2026-11-24",
      to: "2026-11-30",
    })
  })
  it("lists bucket starts with Monday weeks and calendar months", () => {
    expect(
      bucketStarts({ from: "2026-12-02", to: "2026-12-16" }, "week"),
    ).toEqual(["2026-11-30", "2026-12-07", "2026-12-14"])
    expect(
      bucketStarts({ from: "2026-11-15", to: "2027-01-02" }, "month"),
    ).toEqual(["2026-11-01", "2026-12-01", "2027-01-01"])
    expect(
      bucketStarts({ from: "2026-12-01", to: "2026-12-03" }, "day"),
    ).toHaveLength(3)
  })
})

describe("the store's SQL", () => {
  it("applies each schema version once and records it", async () => {
    const { calls, client } = fake([[{ v: 0 }]])
    const store = createStatsStore({ url: "x", client })
    const first = await store.ensureSchema()
    expect(first).toEqual({ version: 1, applied: [1] })
    const text = calls.map((c) => c.query).join("\n")
    for (const table of [
      "events",
      "daily_site",
      "daily_dim",
      "daily_funnel",
      "schema_version",
    ])
      expect(text).toContain(`kk_stats.${table}`)
    expect(text).toContain("TTL toDateTime(ts) + INTERVAL 14 MONTH")
    expect(text).not.toMatch(/daily_\w+[^)]*TTL/s)

    const again = fake([[{ v: 1 }]])
    const second = await createStatsStore({
      url: "x",
      client: again.client,
    }).ensureSchema()
    expect(second).toEqual({ version: 1, applied: [] })
    expect(
      again.calls.filter((c) =>
        /CREATE TABLE IF NOT EXISTS kk_stats\.events/.test(c.query ?? ""),
      ),
    ).toHaveLength(0)
  })

  it("refuses a database name that is not a plain identifier", () => {
    expect(() =>
      createStatsStore({
        url: "x",
        database: "kk; DROP",
        client: fake().client,
      }),
    ).toThrow(/identifier/)
  })

  it("passes every value as a parameter", async () => {
    const { calls, client } = fake([[], []])
    const store = createStatsStore({ url: "x", client })
    await store.top({
      site: "plekje'; DROP TABLE x; --",
      dim: "page",
      from: "2026-12-01",
      to: "2026-12-07",
      leadPatterns: ["/features", "/blog/*'; --"],
    })
    const call = calls[0]!
    expect(call.query).not.toContain("DROP")
    expect(call.query).not.toContain("--")
    expect(call.params).toMatchObject({
      sites: ["plekje'; DROP TABLE x; --"],
      dim: "page",
      pe0: "/features",
    })
  })

  it("refuses an unknown dimension and a bad day", async () => {
    const store = createStatsStore({ url: "x", client: fake().client })
    await expect(
      store.top({
        dim: "path; DROP" as never,
        from: "2026-12-01",
        to: "2026-12-02",
      }),
    ).rejects.toThrow(/dimension/)
    await expect(
      store.summary({ from: "yesterday", to: "2026-12-02" }),
    ).rejects.toThrow(/YYYY-MM-DD/)
  })

  it("fills series gaps with zeros", async () => {
    const { client } = fake([
      [{ bucket: "2026-12-02", visitors: "5", pageviews: "9" }],
    ])
    const store = createStatsStore({ url: "x", client })
    const points = await store.series({ from: "2026-12-01", to: "2026-12-03" })
    expect(points).toEqual([
      { bucket: "2026-12-01", visitors: 0, pageviews: 0 },
      { bucket: "2026-12-02", visitors: 5, pageviews: 9 },
      { bucket: "2026-12-03", visitors: 0, pageviews: 0 },
    ])
  })

  it("reads a summary as rates", async () => {
    const { client } = fake([
      [{ visitors: "10", pageviews: "25", bounces: "4", duration_sec: "300" }],
    ])
    const s = await createStatsStore({ url: "x", client }).summary({
      from: "2026-12-01",
      to: "2026-12-03",
    })
    expect(s).toEqual({
      visitors: 10,
      pageviews: 25,
      bounceRate: 0.4,
      avgDurationSec: 30,
    })
  })

  it("asks forgetRefs in lower case and does nothing for none", async () => {
    const { calls, client } = fake()
    const store = createStatsStore({ url: "x", client })
    await store.forgetRefs([])
    expect(calls).toHaveLength(0)
    await store.forgetRefs(["ABC-123", "abc-123"])
    expect(calls).toHaveLength(2)
    expect(calls[0]!.params).toEqual({ codes: ["abc-123"] })
  })

  it("combines raw and daily funnel rows around the 14 month cutoff", async () => {
    const def = defineFunnel({
      key: "signup",
      name: "s",
      steps: [
        { event: "a", label: "A" },
        { event: "b", label: "B" },
      ],
      breakdowns: ["user_type"],
    })
    const { calls, client } = fake([
      [{ reached: "2", source: "direct", country: "NL", a0: "new", n: "3" }],
      [{ reached: 1, source: "google", country: "BE", n: "4" }],
    ])
    const store = createStatsStore({
      url: "x",
      client,
      now: () => new Date("2026-12-05T12:00:00Z"),
    })
    const steps = await store.funnel({
      site: "plekje",
      funnel: def,
      from: "2025-01-01",
      to: "2026-12-05",
    })
    expect(steps.map((s) => s.count)).toEqual([7, 3])
    expect(calls).toHaveLength(2)
    expect(calls[0]!.query).toContain("kk_stats.events")
    expect(calls[1]!.query).toContain("kk_stats.daily_funnel")
    expect(calls[0]!.params).toMatchObject({
      steps: ["a", "b"],
      k0: "user_type",
    })
    // A visitor's steps join across page loads; the journey only stands in
    // for a visitor the app could not name.
    expect(calls[0]!.query).toContain(
      "GROUP BY if(visitor != '', visitor, journey)",
    )
  })

  it("writes counted days with a newer version each time", async () => {
    const { calls, client } = fake()
    const store = createStatsStore({
      url: "x",
      client,
      now: () => new Date(1_000),
    })
    const input = {
      site: "blog",
      day: "2026-12-04",
      summary: { visitors: 3.4, pageviews: 5, bounces: 1, durationSec: 90 },
      dims: [
        {
          dim: "page" as const,
          key: "/p",
          extra: "post-1",
          visitors: 2,
          pageviews: 3,
        },
      ],
    }
    await store.writeDaily(input)
    await store.writeDaily(input)
    const versions = calls
      .filter((c) => c.kind === "insert")
      .map((c) => (c.values![0] as { version: number }).version)
    expect(versions[0]).toBeLessThan(versions[2]!)
    expect((calls[0]!.values![0] as { visitors: number }).visitors).toBe(3)
    await expect(store.writeDaily({ site: "b", day: "nope" })).rejects.toThrow()
  })
})
