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
import { resetSession } from "./session"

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
  resetSession()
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
    expect(sent[0]).toMatchObject({ entry: false })
    expect(sent[0]).not.toHaveProperty("referrer")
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

  it("records a landing funnel step once per page load", async () => {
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

  it("ignores adoptJourney: nothing is read from the device", async () => {
    mount(<StatsBeacon path="/" adoptJourney="plek_funnel_id" />)
    await settle()
    expect(String(sent[0]!.journey)).toMatch(/^[0-9a-f-]{36}$/)
  })

  it("starts a new journey on a new page load, and is not a landing when a page of the site sent the visitor", async () => {
    Object.defineProperty(document, "referrer", {
      value: "",
      configurable: true,
    })
    mount(<StatsBeacon path="/" />)
    await settle()
    expect(sent[0]).toMatchObject({ entry: true })
    const first = sent[0]!.journey

    act(() => root?.unmount())
    resetSession()
    Object.defineProperty(document, "referrer", {
      value: `${window.location.origin}/`,
      configurable: true,
    })
    mount(<StatsBeacon path="/register" />)
    await settle()
    expect(sent[1]).toMatchObject({ entry: false })
    expect(sent[1]).not.toHaveProperty("referrer")
    expect(sent[1]!.journey).not.toBe(first)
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

describe("Do Not Track and Global Privacy Control", () => {
  const set = (target: object, name: string, value: unknown) =>
    Object.defineProperty(target, name, { value, configurable: true })

  it.each([
    ["navigator.doNotTrack 1", () => set(navigator, "doNotTrack", "1")],
    ["navigator.doNotTrack yes", () => set(navigator, "doNotTrack", "yes")],
    ["navigator.msDoNotTrack", () => set(navigator, "msDoNotTrack", "1")],
    ["window.doNotTrack", () => set(window, "doNotTrack", "1")],
    [
      "a legacy signal behind an unspecified one",
      () => {
        set(navigator, "doNotTrack", "unspecified")
        set(window, "doNotTrack", "1")
      },
    ],
    [
      "globalPrivacyControl",
      () => set(navigator, "globalPrivacyControl", true),
    ],
  ])("sends nothing for %s", async (_name, arm) => {
    arm()
    mount(<StatsBeacon path="/" funnel={{ key: "signup", step: "landing" }} />)
    trackStep("signup", "account")
    track("cta")
    await settle()
    expect(sent).toEqual([])
    set(window, "doNotTrack", undefined)
    set(navigator, "msDoNotTrack", undefined)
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

describe("nothing is kept on the device", () => {
  it("never touches cookies, Web Storage or IndexedDB, whatever is called", async () => {
    const touched: string[] = []
    const trap = (name: string) =>
      new Proxy(
        {},
        {
          get: (_t, prop) => {
            touched.push(`${name}.${String(prop)}`)
            return undefined
          },
          set: (_t, prop) => {
            touched.push(`${name}.${String(prop)}=`)
            return true
          },
        },
      )
    vi.stubGlobal("sessionStorage", trap("sessionStorage"))
    vi.stubGlobal("localStorage", trap("localStorage"))
    vi.stubGlobal("indexedDB", trap("indexedDB"))
    const cookie = vi.spyOn(document, "cookie", "get")
    const setCookie = vi.spyOn(document, "cookie", "set")
    window.history.replaceState({}, "", "/?utm_source=x&ref=ABC")
    mount(
      <StatsBeacon
        path="/"
        adoptJourney="old"
        funnel={{ key: "signup", step: "landing" }}
      />,
    )
    await settle()
    act(() => root!.render(<StatsBeacon path="/b" />))
    await settle()
    trackStep("signup", "account", { user_type: "new" })
    track("cta")
    journeyId()
    await settle()
    expect(sent.length).toBeGreaterThan(3)
    expect(touched).toEqual([])
    expect(cookie).not.toHaveBeenCalled()
    expect(setCookie).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})
