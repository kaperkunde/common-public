/** @vitest-environment happy-dom */
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"

import { StatsBeacon, journeyId, track, trackStep } from "./index"

type Sent = Record<string, unknown>
let sent: Sent[] = []
let root: Root | undefined
let host: HTMLElement | undefined

beforeAll(() => {
  ;(
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true
})

beforeEach(() => {
  sent = []
  sessionStorage.clear()
  window.history.replaceState({}, "", "/")
  Object.defineProperty(navigator, "doNotTrack", {
    value: null,
    configurable: true,
  })
  Object.defineProperty(navigator, "globalPrivacyControl", {
    value: undefined,
    configurable: true,
  })
  Object.defineProperty(navigator, "sendBeacon", {
    configurable: true,
    value: (_url: string, blob: Blob) => {
      void blob.text().then((t) => sent.push(JSON.parse(t)))
      return true
    },
  })
})

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  vi.restoreAllMocks()
})

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 20))
  })

function mount(node: React.ReactNode) {
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(node))
}

describe("StatsBeacon", () => {
  it("sends a page view on mount and on every change of path, with the visit's first touch only on the first", async () => {
    window.history.replaceState(
      {},
      "",
      "/?utm_source=Newsletter&utm_campaign=spring&ref=ABC-1&secret=1",
    )
    Object.defineProperty(document, "referrer", {
      value: "https://news.example.org/post",
      configurable: true,
    })
    mount(<StatsBeacon path="/features" />)
    await settle()
    act(() => root!.render(<StatsBeacon path="/about" />))
    await settle()
    expect(sent).toHaveLength(2)
    expect(sent[0]).toMatchObject({
      t: "pageview",
      path: "/features",
      entry: true,
      referrer: "https://news.example.org/post",
      utmSource: "Newsletter",
      utmCampaign: "spring",
      ref: "ABC-1",
    })
    expect(sent[1]).toMatchObject({
      t: "pageview",
      path: "/about",
      entry: false,
    })
    expect(sent[1]).not.toHaveProperty("referrer")
    expect(sent[0]!.journey).toBe(sent[1]!.journey)
    expect(JSON.stringify(sent)).not.toContain("secret=1")
  })

  it("does not take the site's own page as a referrer", async () => {
    Object.defineProperty(document, "referrer", {
      value: `${window.location.origin}/x`,
      configurable: true,
    })
    mount(<StatsBeacon path="/" />)
    await settle()
    expect(sent[0]!.referrer).toBe("")
  })

  it("sends nothing under Do Not Track or Global Privacy Control", async () => {
    Object.defineProperty(navigator, "doNotTrack", {
      value: "1",
      configurable: true,
    })
    mount(<StatsBeacon path="/" />)
    await settle()
    trackStep("signup", "landing")
    track("cta")
    await settle()
    expect(sent).toEqual([])

    act(() => root?.unmount())
    Object.defineProperty(navigator, "doNotTrack", {
      value: null,
      configurable: true,
    })
    Object.defineProperty(navigator, "globalPrivacyControl", {
      value: true,
      configurable: true,
    })
    mount(<StatsBeacon path="/" />)
    await settle()
    expect(sent).toEqual([])
  })

  it("records a landing funnel step once per tab session", async () => {
    mount(<StatsBeacon path="/" funnel={{ key: "signup", step: "landing" }} />)
    await settle()
    act(() =>
      root!.render(
        <StatsBeacon path="/b" funnel={{ key: "signup", step: "landing" }} />,
      ),
    )
    await settle()
    expect(sent.filter((s) => s.t === "step")).toHaveLength(1)
    expect(sent.find((s) => s.t === "step")).toMatchObject({
      funnel: "signup",
      step: "landing",
    })
  })

  it("adopts an earlier journey id so a tab open across a deploy stays one journey", async () => {
    sessionStorage.setItem("plek_funnel_id", "old-journey-id")
    mount(<StatsBeacon path="/" adoptJourney="plek_funnel_id" />)
    await settle()
    expect(sent[0]!.journey).toBe("old-journey-id")
    expect(journeyId()).toBe("old-journey-id")
  })

  it("falls back to fetch keepalive when there is no sendBeacon, and posts to the chosen endpoint", async () => {
    Object.defineProperty(navigator, "sendBeacon", {
      value: undefined,
      configurable: true,
    })
    const calls: Array<[string, RequestInit]> = []
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      calls.push([url, init])
      return Promise.resolve(new Response(null, { status: 204 }))
    })
    mount(<StatsBeacon path="/" endpoint="/api/s" />)
    await settle()
    expect(calls[0]![0]).toBe("/api/s")
    expect(calls[0]![1].keepalive).toBe(true)
    vi.unstubAllGlobals()
  })
})

describe("trackStep and track", () => {
  it("carry the journey, the attributes that have a value and the first touch", async () => {
    window.history.replaceState({}, "", "/register?utm_source=x")
    trackStep("signup", "account", { user_type: "new", empty: undefined })
    track("cta_click", { label: "hero" })
    await settle()
    expect(sent[0]).toMatchObject({
      t: "step",
      funnel: "signup",
      step: "account",
      path: "/register",
      attrs: { user_type: "new" },
      utmSource: "x",
    })
    expect(sent[1]).toMatchObject({
      t: "event",
      name: "cta_click",
      attrs: { label: "hero" },
    })
    expect(sent[0]!.journey).toBe(sent[1]!.journey)
    expect(journeyId()).toBe(sent[0]!.journey)
  })
})
