import { describe, expect, it } from "vitest"

import {
  browserOf,
  buildFunnel,
  canonicalSource,
  cleanPath,
  defineFunnel,
  deviceOf,
  furthestStep,
  isBot,
  matchPage,
  osOf,
  sourceOf,
  statsEventProblem,
} from "../index"
import { visitorId } from "../server"
import type { FunnelRow } from "./types"

const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
const IPAD =
  "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"

describe("visitorId", () => {
  const morning = new Date("2026-09-25T00:00:01.000Z")
  const evening = new Date("2026-09-25T23:59:59.000Z")
  const next = new Date("2026-09-26T00:00:00.000Z")
  const args = { secret: "test-secret", ip: "203.0.113.7" }

  it("is 16 hex characters", () => {
    expect(visitorId({ ...args, at: morning })).toMatch(/^[0-9a-f]{16}$/)
  })
  it("is stable within a UTC day and changes at midnight", () => {
    expect(visitorId({ ...args, at: morning })).toBe(
      visitorId({ ...args, at: evening }),
    )
    expect(visitorId({ ...args, at: evening })).not.toBe(
      visitorId({ ...args, at: next }),
    )
  })
  it("differs per IP and per secret", () => {
    const base = visitorId({ ...args, at: morning })
    expect(visitorId({ ...args, ip: "203.0.113.8", at: morning })).not.toBe(
      base,
    )
    expect(visitorId({ ...args, secret: "other", at: morning })).not.toBe(base)
  })
  it("is empty without a secret or an address, rather than guessable", () => {
    expect(visitorId({ secret: undefined, ip: "1.2.3.4" })).toBe("")
    expect(visitorId({ secret: "  ", ip: "1.2.3.4" })).toBe("")
    expect(visitorId({ secret: "s", ip: "" })).toBe("")
  })
})

describe("user agents", () => {
  it("knows robots and scripts, and a missing agent", () => {
    for (const ua of [
      "",
      "Googlebot/2.1 (+http://www.google.com/bot.html)",
      "curl/8.4.0",
      "python-requests/2.31",
      "Mozilla/5.0 (compatible; GPTBot/1.0)",
    ])
      expect(isBot(ua), ua).toBe(true)
    expect(isBot(CHROME)).toBe(false)
    expect(isBot(IPHONE)).toBe(false)
  })
  it("sorts devices, browsers and systems", () => {
    expect(deviceOf(CHROME)).toBe("desktop")
    expect(deviceOf(IPHONE)).toBe("mobile")
    expect(deviceOf(IPAD)).toBe("tablet")
    expect(browserOf(CHROME)).toBe("Chrome")
    expect(browserOf(IPHONE)).toBe("Safari")
    expect(osOf(CHROME)).toBe("macOS")
    expect(osOf(IPHONE)).toBe("iOS")
  })
})

describe("cleanPath", () => {
  it("drops the query, the fragment and a trailing slash", () => {
    expect(cleanPath("/features/?a=1#x")).toBe("/features")
    expect(cleanPath("/")).toBe("/")
    expect(cleanPath("")).toBe("")
    expect(cleanPath("blog//post")).toBe("/blog/post")
    expect(cleanPath("https://plek.je/blog/a?x=1")).toBe("/blog/a")
    expect(cleanPath("//evil.example/x")).toBe("/evil.example/x")
  })
  it("cuts at 512 characters", () => {
    expect(cleanPath("/" + "a".repeat(600))).toHaveLength(512)
  })
})

describe("matchPage", () => {
  it("matches exactly or by prefix", () => {
    expect(matchPage("/features", "/features")).toBe(true)
    expect(matchPage("/features", "/features/more")).toBe(false)
    expect(matchPage("/blog/*", "/blog/a")).toBe(true)
    expect(matchPage("/blog/*", "/blog")).toBe(true)
    expect(matchPage("/blog/*", "/blogger")).toBe(false)
    expect(matchPage("/", "/")).toBe(true)
    expect(matchPage("/", "/x")).toBe(false)
  })
})

describe("canonicalSource", () => {
  it("is direct without anything", () => {
    expect(canonicalSource("")).toBe("direct")
    expect(canonicalSource(undefined)).toBe("direct")
  })
  it("merges shims, tags and hosts", () => {
    expect(canonicalSource("l.facebook.com")).toBe("facebook")
    expect(canonicalSource("FB")).toBe("facebook")
    expect(canonicalSource("www.google.nl")).toBe("google")
    expect(canonicalSource("t.co")).toBe("twitter/x")
    expect(canonicalSource("news.example.org")).toBe("news.example.org")
  })
  it("lets a campaign tag win over the referrer", () => {
    expect(
      sourceOf({ utmSource: "newsletter", referrerHost: "mail.google.com" }),
    ).toBe("newsletter")
    expect(sourceOf({ referrerHost: "duckduckgo.com" })).toBe("duckduckgo")
    expect(sourceOf({})).toBe("direct")
  })
})

const signup = defineFunnel({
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
      exclude: ["existing"],
    },
  ],
})

const row = (
  reached: number,
  count: number,
  source = "direct",
  attrs: Record<string, string> = {},
  country = "NL",
): FunnelRow => ({ reached, source, country, attrs, count })

describe("defineFunnel", () => {
  it("refuses a bad declaration", () => {
    expect(() =>
      defineFunnel({ key: "Bad Key", name: "x", steps: [] }),
    ).toThrow()
    // The center takes funnel keys of `[a-z0-9_-]{1,40}`: a dot or a 41st character never arrives.
    const steps = [
      { event: "a", label: "A" },
      { event: "b", label: "B" },
    ]
    expect(() => defineFunnel({ key: "sign.up", name: "x", steps })).toThrow()
    expect(() =>
      defineFunnel({ key: "s".repeat(41), name: "x", steps }),
    ).toThrow()
    expect(() =>
      defineFunnel({ key: "sign-up_2", name: "x", steps }),
    ).not.toThrow()
    expect(() =>
      defineFunnel({
        key: "f",
        name: "f",
        steps: [
          { event: "a", label: "A" },
          { event: "a", label: "A again" },
        ],
      }),
    ).toThrow(/repeated/)
    expect(() =>
      defineFunnel({
        key: "f",
        name: "f",
        steps: [{ event: "a", label: "A" }],
      }),
    ).toThrow(/two steps/)
  })
})

describe("furthestStep", () => {
  it("is the highest declared step seen", () => {
    expect(furthestStep(signup, ["landing", "account"])).toBe(3)
    expect(furthestStep(signup, ["nope"])).toBe(0)
  })
})

describe("buildFunnel", () => {
  it("counts a journey at every step up to its furthest, so a missed middle step does not delete it", () => {
    // 10 reached the end (one of them never sent "email"), 5 stopped at 2, 5 at 1.
    const steps = buildFunnel([row(3, 10), row(2, 5), row(1, 5)], signup)
    expect(steps.map((s) => s.count)).toEqual([20, 15, 10])
    expect(steps[0]).toMatchObject({ pct: 100, stepPct: 100, dropped: 0 })
    expect(steps[1]).toMatchObject({ pct: 75, stepPct: 75, dropped: 5 })
    expect(steps[2]!.stepPct).toBeCloseTo(66.67, 1)
    expect(steps[2]!.dropped).toBe(5)
  })

  it("handles an empty funnel", () => {
    const steps = buildFunnel([], signup)
    expect(steps.map((s) => s.count)).toEqual([0, 0, 0])
    expect(steps[0]!.segments).toBeUndefined()
    expect(steps[1]!.stepPct).toBe(0)
  })

  it("groups by source, folding the long tail into other and keeping segments summing to the count", () => {
    const rows = Array.from({ length: 9 }, (_, i) =>
      row(2, 10 - i, `site${i}.test`),
    )
    const steps = buildFunnel(rows, signup, { groupBy: "source" })
    for (const step of steps.slice(0, 2)) {
      expect(step.segments!.reduce((sum, s) => sum + s.count, 0)).toBe(
        step.count,
      )
      expect(step.segments!.length).toBeLessThanOrEqual(6)
      expect(step.segments!.some((s) => s.label === "other")).toBe(true)
    }
    expect(steps[2]!.segments).toBeUndefined()
  })

  it("names the same groups at every step", () => {
    const rows = [
      row(1, 100, "a.test"),
      row(1, 90, "b.test"),
      row(3, 1, "c.test"),
      ...Array.from({ length: 8 }, (_, i) => row(1, 50 - i, `s${i}.test`)),
    ]
    const steps = buildFunnel(rows, signup)
    const labels = (i: number) => steps[i]!.segments!.map((s) => s.label)
    // "c.test" is too small to be named at the entry, so it is "other" down the funnel too.
    expect(labels(0)).not.toContain("c.test")
    expect(labels(2)).toEqual(["other"])
  })

  it("groups by country with readable names and by a declared attribute with unknown", () => {
    const rows = [
      row(2, 4, "direct", { user_type: "new" }, "NL"),
      row(2, 3, "direct", {}, "BE"),
      row(1, 2, "direct", {}, ""),
    ]
    const byCountry = buildFunnel(rows, signup, { groupBy: "country" })
    expect(byCountry[0]!.segments).toEqual([
      { label: "Netherlands", count: 4 },
      { label: "Belgium", count: 3 },
      { label: "unknown", count: 2 },
    ])
    const byType = buildFunnel(rows, signup, { groupBy: "user_type" })
    expect(byType[1]!.segments).toEqual([
      { label: "new", count: 4 },
      { label: "unknown", count: 3 },
    ])
  })

  it("applies a filter but keeps journeys that never said what they are", () => {
    const rows = [
      row(3, 5, "direct", { user_type: "new" }),
      row(3, 7, "direct", { user_type: "existing" }),
      row(1, 4),
    ]
    expect(buildFunnel(rows, signup).map((s) => s.count)).toEqual([16, 12, 12])
    expect(
      buildFunnel(rows, signup, { filters: ["new"] }).map((s) => s.count),
    ).toEqual([9, 5, 5])
    expect(
      buildFunnel(rows, signup, { filters: ["nonexistent"] })[0]!.count,
    ).toBe(16)
  })
})

describe("statsEventProblem", () => {
  const ok = {
    id: "0b6c7c3e-8f43-4a43-9d0e-5d8f8a9b1c2d",
    ts: "2026-12-14T10:00:00.000Z",
    host: "plek.je",
    kind: "pageview",
    path: "/",
    visitor: "0123456789abcdef",
  }
  const problem = (extra: Record<string, unknown>) =>
    statsEventProblem({ ...ok, ...extra })

  it("takes a plain page view, and every optional field when it is well formed", () => {
    expect(statsEventProblem(ok)).toBeUndefined()
    expect(
      problem({
        kind: "event",
        name: "account",
        funnel: "sign-up",
        step: "account",
        journey: "11111111-1111-4111-8111-111111111111",
        referrerHost: "google.nl",
        utmSource: "s".repeat(100),
        utmMedium: "m",
        utmCampaign: "c",
        ref: "r".repeat(64),
        country: "NL",
        device: "mobile",
        browser: "Samsung Internet",
        os: "Android",
        attrs: { a: "x".repeat(64), b: "", c: "1", d: "2", e: "3" },
        entry: false,
      }),
    ).toBeUndefined()
    expect(problem({ visitor: "" })).toBeUndefined()
  })

  it("refuses what the center's ingest refuses, field by field", () => {
    const refused: Record<string, unknown>[] = [
      { host: "" },
      { host: "h".repeat(254) },
      { kind: "click" },
      { path: "features" },
      { path: `/${"p".repeat(512)}` },
      { visitor: "ABCDEF" },
      { visitor: "0".repeat(33) },
      { visitor: undefined },
      { name: "Sign Up" },
      { name: "n".repeat(65) },
      { journey: "not-a-uuid!" },
      { journey: "abc" },
      { journey: "a".repeat(41) },
      { funnel: "sign.up", step: "a" },
      { funnel: "f".repeat(41), step: "a" },
      { funnel: "signup" },
      { step: "a" },
      { step: "Bad Step", funnel: "signup" },
      { referrerHost: "r".repeat(254) },
      { utmSource: "s".repeat(101) },
      { ref: "r".repeat(65) },
      { country: "" },
      { country: "NLD" },
      { device: "watch" },
      { browser: "b".repeat(41) },
      { os: "o".repeat(41) },
      { attrs: { "Bad Key": "x" } },
      { attrs: { a: "x".repeat(65) } },
      { attrs: { a: "1", b: "2", c: "3", d: "4", e: "5", f: "6" } },
      { entry: "no" },
      { id: "i".repeat(65) },
      { ts: "yesterday" },
      { kind: "event" },
    ]
    for (const extra of refused)
      expect(problem(extra), JSON.stringify(extra)).toBeTypeOf("string")
  })
})
