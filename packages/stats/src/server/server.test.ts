import { createServer } from "node:http"
import { Readable } from "node:stream"
import type { AddressInfo } from "node:net"

import { afterEach, describe, expect, it, vi } from "vitest"

import { defineFunnel, statsEventProblem } from "../index"
import { startStatsSink, type StatsSink } from "../testing"
import {
  beaconHandler,
  createStats,
  nodeBeaconHandler,
  memoryRateLimit,
  visitorId,
} from "./index"
import type { StatsOptions } from "./index"

const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"

const signup = defineFunnel({
  key: "signup",
  name: "Sign-up",
  steps: [
    { event: "landing", label: "Landing" },
    { event: "account", label: "Account" },
  ],
})

let sink: StatsSink | undefined
afterEach(async () => {
  await sink?.close()
  sink = undefined
})

async function setup(options: Partial<StatsOptions> = {}) {
  sink = await startStatsSink({ key: "sk_test" })
  const stats = createStats({
    centerUrl: sink.url,
    appKey: "sk_test",
    hmacSecret: "secret",
    funnels: [signup],
    events: ["cta_click"],
    ignore: ["/admin/*", "/api/*"],
    flushMs: 60_000,
    retryMs: 5,
    ...options,
  })
  return { stats, sink }
}

const browser = (extra: Record<string, string> = {}) =>
  new Headers({
    "user-agent": CHROME,
    host: "plek.je",
    "x-forwarded-for": "198.51.100.4",
    "cf-ipcountry": "NL",
    ...extra,
  })

describe("createStats rules", () => {
  it("records a page view with a pseudonymous visitor and derived fields, and no address or agent", async () => {
    const { stats, sink } = await setup()
    await stats.pageview(
      browser({ referer: "https://www.google.nl/search?q=x" }),
      {
        path: "/features?utm_campaign=spring&ref=ABC-123&secret=1",
      },
    )
    await stats.flush()
    const [event] = sink.events()
    expect(event).toMatchObject({
      host: "plek.je",
      kind: "pageview",
      path: "/features",
      country: "NL",
      device: "desktop",
      browser: "Chrome",
      os: "macOS",
      referrerHost: "google.nl",
      utmCampaign: "spring",
      ref: "ABC-123",
    })
    expect(event!.visitor).toMatch(/^[0-9a-f]{16}$/)
    expect(event!.id).toBeTruthy()
    const text = JSON.stringify(event)
    expect(text).not.toContain("198.51.100.4")
    expect(text).not.toContain("Mozilla")
    expect(text).not.toContain("secret=1")
  })

  it("records nothing for Do Not Track or Global Privacy Control", async () => {
    const { stats, sink } = await setup()
    await stats.pageview(browser({ dnt: "1" }), { path: "/" })
    await stats.pageview(browser({ "sec-gpc": "1" }), { path: "/" })
    await stats.flush()
    expect(sink.events()).toEqual([])
  })

  it("skips robots, a missing agent, prefetches and non-GET requests", async () => {
    const { stats, sink } = await setup()
    await stats.pageview(browser({ "user-agent": "Googlebot/2.1" }), {
      path: "/",
    })
    await stats.pageview(new Headers({ host: "plek.je" }), { path: "/" })
    await stats.pageview(browser({ purpose: "prefetch" }), { path: "/" })
    await stats.pageview(browser({ "sec-purpose": "prefetch;prerender" }), {
      path: "/",
    })
    await stats.pageview(browser({ "next-router-prefetch": "1" }), {
      path: "/",
    })
    await stats.pageview(browser(), { path: "/", method: "POST" })
    await stats.flush()
    expect(sink.events()).toEqual([])
    await stats.pageview(browser(), { path: "/", method: "GET" })
    await stats.flush()
    expect(sink.events()).toHaveLength(1)
  })

  it("skips ignored paths", async () => {
    const { stats, sink } = await setup()
    await stats.pageview(browser(), { path: "/admin/users" })
    await stats.pageview(browser(), { path: "/api/x" })
    await stats.flush()
    expect(sink.events()).toEqual([])
  })

  it("does not count the site's own pages as a referrer", async () => {
    const { stats, sink } = await setup()
    await stats.pageview(browser({ referer: "https://plek.je/features" }), {
      path: "/x",
    })
    await stats.flush()
    expect(sink.events()[0]!.referrerHost).toBeUndefined()
  })

  it("marks a click inside the site as no entry, and a visit's first page view as one", async () => {
    const { stats, sink } = await setup()
    await stats.pageview(browser({ referer: "https://www.plek.je/features" }), {
      path: "/about",
    })
    await stats.pageview(browser({ referer: "https://google.nl/" }), {
      path: "/about",
    })
    await stats.pageview(browser(), { path: "/about" })
    await stats.pageview(browser({ referer: "https://plek.je/" }), {
      path: "/about",
      entry: true,
    })
    await stats.flush()
    expect(sink.events().map((e) => e.entry)).toEqual([
      false,
      undefined,
      undefined,
      undefined,
    ])
  })

  it("asks the app's country resolver only when the CDN said nothing", async () => {
    const country = vi.fn(() => "be")
    const { stats, sink } = await setup({ country })
    await stats.pageview(browser(), { path: "/" })
    await stats.pageview(
      new Headers({
        "user-agent": CHROME,
        host: "plek.je",
        "x-forwarded-for": "1.1.1.1",
      }),
      { path: "/" },
    )
    await stats.flush()
    expect(country).toHaveBeenCalledTimes(1)
    expect(sink.events().map((e) => e.country)).toEqual(["NL", "BE"])
  })

  it("has no visitor id without a secret", async () => {
    const { stats, sink } = await setup({ hmacSecret: undefined })
    await stats.pageview(browser(), { path: "/" })
    await stats.flush()
    expect(sink.events()[0]!.visitor).toBe("")
  })

  it("keeps at most five short attributes", async () => {
    const { stats, sink } = await setup()
    await stats.event(browser(), "cta_click", {
      path: "/",
      attrs: { a: "1", b: "2", c: "3", d: "4", e: "5", f: "6", "Bad Key": "x" },
    })
    await stats.flush()
    expect(Object.keys(sink.events()[0]!.attrs!)).toHaveLength(5)
  })

  it("records funnel steps with the journey it was handed", async () => {
    const { stats, sink } = await setup()
    await stats.funnelStep(browser(), "signup", "account", {
      journey: "11111111-1111-4111-8111-111111111111",
      attrs: { user_type: "new" },
    })
    await stats.flush()
    expect(sink.events()[0]).toMatchObject({
      kind: "event",
      name: "account",
      funnel: "signup",
      step: "account",
      journey: "11111111-1111-4111-8111-111111111111",
      attrs: { user_type: "new" },
    })
  })

  it("is a no-op without a center or key", async () => {
    const stats = createStats({})
    await stats.pageview(browser(), { path: "/" })
    expect(stats.queued()).toBe(0)
    expect(await stats.syncConfig()).toMatchObject({ ok: false })
    await stats.flush()
  })
})

describe("only what the center takes", () => {
  const plain = (extra: Record<string, string> = {}) =>
    new Headers({
      "user-agent": CHROME,
      host: "plek.je",
      "x-forwarded-for": "198.51.100.4",
      ...extra,
    })

  it("leaves country out when neither the CDN nor a lookup could tell", async () => {
    const { stats, sink } = await setup()
    await stats.pageview(plain(), { path: "/" })
    await stats.flush()
    const [event] = sink.events()
    expect(event).toBeDefined()
    expect(event).not.toHaveProperty("country")
    expect(statsEventProblem(event)).toBeUndefined()
  })

  it("leaves country out when the lookup answers nothing, unknown or junk", async () => {
    const answers = ["", "XX", "T1", "zzz", "1A", " "]
    let i = 0
    const { stats, sink } = await setup({ country: () => answers[i++]! })
    for (const _ of answers) await stats.pageview(plain(), { path: "/" })
    await stats.flush()
    expect(sink.events()).toHaveLength(answers.length)
    for (const event of sink.events()) {
      expect(event).not.toHaveProperty("country")
      expect(statsEventProblem(event)).toBeUndefined()
    }
  })

  it("leaves country out when the lookup throws", async () => {
    const { stats, sink } = await setup({
      country: () => {
        throw new Error("no database")
      },
      onError: () => undefined,
    })
    await stats.pageview(plain(), { path: "/" })
    await stats.flush()
    expect(sink.events()[0]).not.toHaveProperty("country")
  })

  it("sends a journey only when it is one the center reads", async () => {
    const { stats, sink } = await setup()
    const good = "11111111-1111-4111-8111-111111111111"
    for (const journey of [good, "not a journey", "abc", "a".repeat(41)])
      await stats.funnelStep(plain(), "signup", "landing", { journey })
    await stats.flush()
    expect(sink.events().map((e) => e.journey)).toEqual([
      good,
      undefined,
      undefined,
      undefined,
    ])
  })

  it("records no step of a funnel whose key the center would refuse", async () => {
    const { stats, sink } = await setup()
    await stats.funnelStep(plain(), "sign.up", "landing")
    await stats.funnelStep(plain(), "s".repeat(41), "landing")
    await stats.funnelStep(plain(), "Signup", "landing")
    await stats.funnelStep(plain(), "", "landing")
    await stats.flush()
    expect(stats.queued()).toBe(0)
    expect(sink.events()).toEqual([])
  })

  it("cuts an attribute's value to 64 characters", async () => {
    const { stats, sink } = await setup()
    await stats.event(plain(), "cta_click", {
      attrs: { user_type: "x".repeat(200) },
    })
    await stats.flush()
    const [event] = sink.events()
    expect(event?.attrs?.user_type).toBe("x".repeat(64))
    expect(statsEventProblem(event)).toBeUndefined()
  })

  it("records nothing for a host longer than 253 characters", async () => {
    const { stats, sink } = await setup()
    await stats.pageview(plain(), { path: "/", host: "a".repeat(254) })
    await stats.pageview(plain({ host: "b".repeat(254) }), { path: "/" })
    await stats.flush()
    expect(sink.events()).toEqual([])
  })

  it("leaves out a referring host longer than 253 characters", async () => {
    const { stats, sink } = await setup()
    const long = `${"r".repeat(60)}.`.repeat(5) + "nl"
    await stats.pageview(plain(), { path: "/", referrer: `https://${long}/` })
    await stats.flush()
    const [event] = sink.events()
    expect(event).toBeDefined()
    expect(event).not.toHaveProperty("referrerHost")
  })

  it("builds nothing the center would drop, whatever it is handed", async () => {
    const { stats, sink } = await setup({ country: () => "" })
    const noisy: Parameters<typeof stats.pageview>[1] = {
      path: `/${"p".repeat(600)}?utm_source=${"s".repeat(150)}&ref=${"r".repeat(90)}`,
      referrer: "https://www.example.com/a",
      journey: "z".repeat(64),
      utmMedium: "m".repeat(150),
      utmCampaign: "c".repeat(150),
      attrs: {
        a: "1".repeat(300),
        b: "2",
        c: "3",
        d: "4",
        e: "5",
        f: "6",
        "Bad Key": "x",
        [`k${"k".repeat(40)}`]: "y",
      },
    }
    await stats.pageview(plain(), noisy)
    await stats.event(plain(), "cta_click", noisy)
    await stats.funnelStep(plain(), "signup", "account", noisy)
    await stats.pageview(plain({ "cf-ipcountry": "XX" }), { path: "" })
    await stats.pageview(plain(), { path: "relative/page" })
    await stats.flush()
    expect(sink.events()).toHaveLength(4)
    for (const event of sink.events())
      expect(statsEventProblem(event)).toBeUndefined()
  })
})

describe("the test sink", () => {
  it("drops and counts an event the center would refuse, as the center does", async () => {
    const sink = await startStatsSink()
    try {
      const res = await fetch(`${sink.url}/api/v1/stats/events`, {
        method: "POST",
        headers: {
          authorization: "Bearer k",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          events: [
            { host: "plek.je", kind: "pageview", path: "/", visitor: "" },
            {
              host: "plek.je",
              kind: "pageview",
              path: "/",
              visitor: "",
              journey: "not a journey",
            },
            { host: "plek.je", kind: "pageview", path: "x", visitor: "" },
          ],
        }),
      })
      const body = (await res.json()) as {
        accepted: number
        dropped: number
        reasons: Record<string, number>
      }
      expect(body).toMatchObject({ accepted: 1, dropped: 2 })
      expect(body.reasons.invalid).toBe(2)
      expect(sink.events()).toHaveLength(1)
    } finally {
      await sink.close()
    }
  })
})

describe("batching and retry", () => {
  it("sends at maxBatch and in requests of at most 500", async () => {
    const { stats, sink } = await setup({ maxBatch: 3 })
    for (let i = 0; i < 3; i++)
      await stats.pageview(browser(), { path: `/p${i}` })
    await vi.waitFor(() => expect(sink.events()).toHaveLength(3))
    expect(stats.queued()).toBe(0)
  })

  it("retries once and then drops, calling onError", async () => {
    const errors: unknown[] = []
    let calls = 0
    const fetch = (async () => {
      calls += 1
      return new Response("nope", { status: 503 })
    }) as unknown as typeof globalThis.fetch
    const stats = createStats({
      centerUrl: "http://center.test",
      appKey: "k",
      fetch,
      retryMs: 1,
      onError: (e) => errors.push(e),
    })
    await stats.pageview(browser(), { path: "/" })
    await stats.flush()
    expect(calls).toBe(2)
    expect(errors).toHaveLength(1)
    expect(stats.queued()).toBe(0)
  })

  it("succeeds on the retry", async () => {
    let calls = 0
    const bodies: string[] = []
    const fetch = (async (_url: string, init: RequestInit) => {
      calls += 1
      if (calls === 1) throw new Error("reset")
      bodies.push(String(init.body))
      return new Response("{}", { status: 202 })
    }) as unknown as typeof globalThis.fetch
    const stats = createStats({
      centerUrl: "http://c.test",
      appKey: "k",
      fetch,
      retryMs: 1,
    })
    await stats.pageview(browser(), { path: "/" })
    await stats.flush()
    expect(calls).toBe(2)
    expect(JSON.parse(bodies[0]!).events).toHaveLength(1)
  })

  it("never throws into a request when the center is unreachable", async () => {
    const stats = createStats({
      centerUrl: "http://127.0.0.1:1",
      appKey: "k",
      retryMs: 1,
      onError: () => {
        throw new Error("a bad hook")
      },
    })
    await stats.pageview(browser(), { path: "/" })
    await expect(stats.flush()).resolves.toBeUndefined()
  })

  it("syncs the funnels and pages", async () => {
    const { stats, sink } = await setup({
      pages: { home: ["/"], lead: ["/features"], ignore: [] },
    })
    expect(await stats.syncConfig()).toEqual({ ok: true })
    expect(sink.config()?.funnels[0]?.key).toBe("signup")
    expect(sink.config()?.pages.lead).toEqual(["/features"])
  })

  it("declares a filter as the one value the center keeps", async () => {
    const { stats, sink } = await setup({
      funnels: [
        {
          ...signup,
          breakdowns: ["user_type"],
          filters: [
            { key: "new", label: "New", attr: "user_type", include: ["new"] },
          ],
        },
      ],
    })
    expect(await stats.syncConfig()).toEqual({ ok: true })
    expect(sink.config()?.funnels).toEqual([
      {
        ...signup,
        breakdowns: ["user_type"],
        filters: [
          { key: "new", label: "New", attr: "user_type", equals: "new" },
        ],
      },
    ])
  })

  it("still declares a funnel whose filter the center cannot take, and says so", async () => {
    const onError = vi.fn()
    const filter = { label: "New", attr: "user_type" }
    const { stats, sink } = await setup({
      onError,
      funnels: [
        {
          ...signup,
          filters: [
            { ...filter, key: "not_existing", exclude: ["existing"] },
            { ...filter, key: "either", include: ["new", "invited"] },
            { ...filter, key: "new", include: ["new"] },
          ],
        },
      ],
      pages: { home: ["/"], lead: [], ignore: [] },
    })
    expect(await stats.syncConfig()).toEqual({ ok: true })
    expect(sink.config()?.funnels[0]?.filters?.map((f) => f.key)).toEqual([
      "new",
    ])
    expect(sink.config()?.pages.home).toEqual(["/"])
    expect(onError.mock.calls.map(([e]) => (e as Error).message)).toEqual([
      expect.stringContaining('"not_existing" of funnel "signup"'),
      expect.stringContaining('"either" of funnel "signup"'),
    ])
  })

  it("has a sink that refuses a filter the center would refuse", async () => {
    const { sink } = await setup()
    const res = await fetch(`${sink.url}/api/v1/stats/config`, {
      method: "PUT",
      headers: { authorization: "Bearer sk_test" },
      body: JSON.stringify({
        funnels: [
          {
            ...signup,
            filters: [
              { key: "new", label: "New", attr: "a", exclude: ["existing"] },
            ],
          },
        ],
      }),
    })
    expect(res.status).toBe(400)
    expect(sink.config()).toBeNull()
  })

  it("is refused by a sink with another key", async () => {
    const { stats } = await setup({ appKey: "wrong" })
    expect(await stats.syncConfig()).toMatchObject({ ok: false, status: 401 })
  })
})

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("https://plek.je/api/stats", {
    method: "POST",
    headers: {
      "user-agent": CHROME,
      "x-forwarded-for": "198.51.100.4",
      host: "plek.je",
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  })

describe("beaconHandler", () => {
  it("answers 204 and records a page view with the browser's own referrer", async () => {
    const { stats, sink } = await setup()
    const handler = beaconHandler(stats)
    const res = await handler(
      post(
        {
          t: "pageview",
          path: "/features",
          referrer: "https://news.example.org/a",
          utmSource: "nl",
          journey: "22222222-2222-4222-8222-222222222222",
        },
        { referer: "https://plek.je/features" },
      ),
    )
    expect(res.status).toBe(204)
    await stats.flush()
    expect(sink.events()[0]).toMatchObject({
      path: "/features",
      referrerHost: "news.example.org",
      utmSource: "nl",
      journey: "22222222-2222-4222-8222-222222222222",
    })
  })

  it("passes on that a page view is inside the visit", async () => {
    const { stats, sink } = await setup()
    await beaconHandler(stats)(
      post({ t: "pageview", path: "/b", entry: false }),
    )
    await beaconHandler(stats)(post({ t: "pageview", path: "/a" }))
    await stats.flush()
    expect(sink.events().map((e) => e.entry)).toEqual([false, undefined])
  })

  it("passes only declared steps and names", async () => {
    const { stats, sink } = await setup()
    const handler = beaconHandler(stats)
    await handler(
      post({ t: "step", funnel: "signup", step: "landing", path: "/" }),
    )
    await handler(
      post({ t: "step", funnel: "signup", step: "invented", path: "/" }),
    )
    await handler(
      post({ t: "step", funnel: "other", step: "landing", path: "/" }),
    )
    await handler(post({ t: "event", name: "cta_click", path: "/" }))
    await handler(post({ t: "event", name: "secret_thing", path: "/" }))
    await stats.flush()
    expect(sink.events().map((e) => e.name)).toEqual(["landing", "cta_click"])
  })

  it("still answers 204 to garbage, oversized bodies and an unknown type", async () => {
    const { stats, sink } = await setup()
    const handler = beaconHandler(stats)
    for (const body of [
      "not json",
      "[]",
      "null",
      JSON.stringify({ t: "pageview", path: "/", pad: "x".repeat(5000) }),
      { t: "weird" },
    ]) {
      expect((await handler(post(body))).status).toBe(204)
    }
    await stats.flush()
    expect(sink.events()).toEqual([])
  })

  it("cuts long values", async () => {
    const { stats, sink } = await setup()
    await beaconHandler(stats)(
      post({
        t: "event",
        name: "cta_click",
        path: "/",
        attrs: { label: "x".repeat(500) },
      }),
    )
    await stats.flush()
    // The center keeps attribute values of at most 64 characters.
    expect(sink.events()[0]!.attrs!.label).toHaveLength(64)
  })

  it("honours Do Not Track in the request too", async () => {
    const { stats, sink } = await setup()
    await beaconHandler(stats)(post({ t: "pageview", path: "/" }, { dnt: "1" }))
    await stats.flush()
    expect(sink.events()).toEqual([])
  })

  it("limits a visitor to 60 a minute by default, and takes a replacement limiter", async () => {
    const { stats, sink } = await setup()
    const handler = beaconHandler(stats, { limit: 2 })
    for (let i = 0; i < 4; i++)
      await handler(post({ t: "pageview", path: `/p${i}` }))
    await stats.flush()
    expect(sink.events()).toHaveLength(2)

    sink.reset()
    const never = beaconHandler(stats, { rateLimit: () => false })
    await never(post({ t: "pageview", path: "/" }))
    await stats.flush()
    expect(sink.events()).toEqual([])
  })

  it("limits one visitor and not another", async () => {
    const { stats, sink } = await setup()
    const handler = beaconHandler(stats, { limit: 1 })
    await handler(post({ t: "pageview", path: "/a" }))
    await handler(post({ t: "pageview", path: "/b" }))
    await handler(
      post(
        { t: "pageview", path: "/c" },
        { "x-forwarded-for": "198.51.100.99" },
      ),
    )
    await stats.flush()
    expect(sink.events().map((e) => e.path)).toEqual(["/a", "/c"])
  })

  it.each([
    ["with a secret", {}],
    ["without a secret", { hmacSecret: undefined }],
    [
      "with the app's own clientIp",
      { clientIp: (h) => (h as Headers).get("x-forwarded-for") ?? "" },
    ],
  ] as [string, Partial<StatsOptions>][])(
    "limits an IPv6 visitor by their /64, %s",
    async (_name, options) => {
      const { stats, sink } = await setup(options)
      const handler = beaconHandler(stats, { limit: 1 })
      for (const [path, ip] of [
        ["/a", "2001:db8::1"],
        ["/b", "2001:db8::2"],
        ["/c", "2001:db8:0:1::1"],
      ] as const) {
        await handler(post({ t: "pageview", path }, { "x-forwarded-for": ip }))
      }
      await stats.flush()
      expect(sink.events().map((e) => e.path)).toEqual(["/a", "/c"])
    },
  )

  it("records an IPv6 visitor by their /64, as the limit counts them", async () => {
    const { stats, sink } = await setup()
    const visits = ["2001:db8::1", "2001:db8::2", "2001:db8:0:1::1"].map((ip) =>
      browser({ "x-forwarded-for": ip }),
    )
    for (const headers of visits) await stats.pageview(headers, { path: "/" })
    await stats.flush()
    const ids = sink.events().map((e) => e.visitor)
    expect(ids[0]).toMatch(/^[0-9a-f]{16}$/)
    expect(ids[1]).toBe(ids[0])
    expect(ids[2]).not.toBe(ids[0])
    expect(visits.map((headers) => stats.visitorKey(headers))).toEqual(ids)
  })

  it("leaves an IPv4 visitor's id as it was", async () => {
    const now = () => new Date("2026-01-02T12:00:00Z")
    const { stats } = await setup({ now })
    expect(stats.visitorKey(browser())).toBe(
      visitorId({ secret: "secret", ip: "198.51.100.4", at: now() }),
    )
  })

  it("keys a request nobody named as anon", async () => {
    const { stats } = await setup()
    expect(stats.visitorKey(new Headers())).toBe("anon")
  })
})

describe("memoryRateLimit", () => {
  it("lets a window's worth through", () => {
    const check = memoryRateLimit(2)
    expect([check("a"), check("a"), check("a"), check("b")]).toEqual([
      true,
      true,
      false,
      true,
    ])
  })
})

describe("nodeBeaconHandler", () => {
  it("reads a raw body and a parsed one", async () => {
    const { stats, sink } = await setup()
    const handler = nodeBeaconHandler(stats)
    const server = createServer((req, res) => void handler(req, res))
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
    const port = (server.address() as AddressInfo).port
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/stats`, {
        method: "POST",
        headers: {
          "user-agent": CHROME,
          "content-type": "text/plain",
          "x-forwarded-for": "198.51.100.4",
        },
        body: JSON.stringify({ t: "pageview", path: "/about" }),
      })
      expect(res.status).toBe(204)
    } finally {
      server.close()
    }
    // pages/api with a body parser: the body is already an object.
    await new Promise<void>((resolve) => {
      const req = Object.assign(new Readable({ read() {} }), {
        headers: { "user-agent": CHROME, host: "plek.je" },
        body: { t: "pageview", path: "/parsed" },
      })
      const res = { statusCode: 0, end: () => resolve() }
      void handler(req as never, res as never)
    })
    await stats.flush()
    expect(sink.events().map((e) => e.path)).toEqual(["/about", "/parsed"])
  })
})

describe("Do Not Track and Global Privacy Control on the server", () => {
  it("record nothing through the Node handler, whichever way the header is cased", async () => {
    const { stats, sink } = await setup()
    const handler = nodeBeaconHandler(stats)
    const server = createServer((req, res) => void handler(req, res))
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
    const port = (server.address() as AddressInfo).port
    const send = (headers: Record<string, string>, body: object) =>
      fetch(`http://127.0.0.1:${port}/api/stats`, {
        method: "POST",
        headers: {
          "user-agent": CHROME,
          "content-type": "text/plain",
          "x-forwarded-for": "198.51.100.4",
          ...headers,
        },
        body: JSON.stringify(body),
      })
    try {
      for (const headers of [{ DNT: "1" }, { "Sec-GPC": "1" }] as Record<
        string,
        string
      >[]) {
        await send(headers, { t: "pageview", path: "/a" })
        await send(headers, {
          t: "step",
          funnel: "signup",
          step: "landing",
          path: "/a",
        })
        await send(headers, { t: "event", name: "cta_click", path: "/a" })
      }
      await send({ DNT: "0" }, { t: "pageview", path: "/counted" })
    } finally {
      server.close()
    }
    await stats.flush()
    expect(sink.events().map((e) => e.path)).toEqual(["/counted"])
  })

  it("record nothing for the server-side calls either", async () => {
    const { stats, sink } = await setup()
    for (const extra of [{ dnt: "1" }, { "sec-gpc": "1" }] as Record<
      string,
      string
    >[]) {
      await stats.pageview(browser(extra), { path: "/" })
      await stats.event(browser(extra), "cta_click", { path: "/" })
      await stats.funnelStep(browser(extra), "signup", "landing", { path: "/" })
    }
    await stats.flush()
    expect(sink.events()).toEqual([])
  })
})
