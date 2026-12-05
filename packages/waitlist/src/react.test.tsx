/** @vitest-environment happy-dom */
import { act, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import { ReferralLink, useReferrals, type UseReferrals } from "./react"

const link = {
  codeId: "ic_1",
  code: "AAAA-BBBB-CCCC",
  url: null,
  scope: "g1",
  label: "Guild",
  personal: false,
  email: null,
  active: true,
  expiresAt: null,
  createdAt: "2026-12-01T00:00:00.000Z",
}
const allowance = { campaignId: "cp", allowance: 3, used: 1, left: 2 }

let root: Root | null = null
let host: HTMLElement | null = null

beforeAll(() => {
  ;(
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true
})
afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

const mount = async (node: ReactNode) => {
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(node))
  return host
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status })

describe("useReferrals", () => {
  const probe = (options: Parameters<typeof useReferrals>[0]) => {
    const seen: { current: UseReferrals | null } = { current: null }
    const Probe = () => {
      seen.current = useReferrals(options)
      return null
    }
    return { seen, Probe }
  }

  it("loads the user's links, allowance and stats for a scope", async () => {
    const fetchImpl = vi.fn(async () =>
      json({
        links: [link],
        allowance,
        stats: { joined: 2, qualified: 1, credited: 1 },
      }),
    )
    const { seen, Probe } = probe({
      scope: "g 1",
      fetch: fetchImpl as unknown as typeof fetch,
    })
    await mount(<Probe />)
    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/referrals/links?scope=g%201",
      expect.anything(),
    )
    expect(seen.current).toMatchObject({
      links: [link],
      allowance,
      stats: { joined: 2 },
      loading: false,
      error: null,
    })
  })

  it("makes a link and a personal code, keeping the allowance current", async () => {
    const personal = { ...link, codeId: "ic_2", personal: true, email: "a@b.c" }
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      if (!init?.method)
        return json({
          links: [],
          allowance,
          stats: { joined: 0, qualified: 0, credited: 0 },
        })
      const body = JSON.parse(init.body as string)
      return json(
        body.email
          ? { link: personal, allowance: { ...allowance, used: 2, left: 1 } }
          : { link, allowance },
      )
    })
    const { seen, Probe } = probe({
      scope: "g1",
      fetch: fetchImpl as unknown as typeof fetch,
    })
    await mount(<Probe />)
    let made: unknown
    await act(async () => {
      made = await seen.current!.ensure("Guild")
    })
    expect(made).toEqual(link)
    await act(async () => {
      await seen.current!.invite("a@b.c")
    })
    expect(seen.current!.links.map((l) => l.codeId)).toEqual(["ic_1", "ic_2"])
    expect(seen.current!.allowance?.left).toBe(1)
    const posts = fetchImpl.mock.calls.filter(([, init]) => init?.method)
    expect(JSON.parse(posts[0]![1]!.body as string)).toEqual({
      scope: "g1",
      label: "Guild",
    })
    expect(JSON.parse(posts[1]![1]!.body as string)).toEqual({
      scope: "g1",
      email: "a@b.c",
    })
  })

  it("says what went wrong in the center's words and answers null", async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method
        ? json(
            { error: { code: "conflict", message: "No invites left." } },
            409,
          )
        : json({
            links: [],
            allowance: null,
            stats: { joined: 0, qualified: 0, credited: 0 },
          }),
    )
    const { seen, Probe } = probe({
      fetch: fetchImpl as unknown as typeof fetch,
    })
    await mount(<Probe />)
    let made: unknown = "unset"
    await act(async () => {
      made = await seen.current!.invite("a@b.c")
    })
    expect(made).toBeNull()
    expect(seen.current!.error).toBe("No invites left.")
  })
})

describe("ReferralLink", () => {
  it("shows the link, copies it and says so", async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    })
    const el = await mount(
      <ReferralLink
        link={link}
        url="https://app.test/invite/AAAABBBBCCCC"
        classNames={{ root: "r", button: "b" }}
        words={{ copy: "Kopieer", copied: "Gekopieerd" }}
      />,
    )
    const input = el.querySelector("input")!
    expect(input.value).toBe("https://app.test/invite/AAAABBBBCCCC")
    expect(el.querySelector(".r")).not.toBeNull()
    const button = el.querySelector("button.b") as HTMLButtonElement
    expect(button.textContent).toBe("Kopieer")
    await act(async () => button.click())
    expect(writeText).toHaveBeenCalledWith(
      "https://app.test/invite/AAAABBBBCCCC",
    )
    expect(button.textContent).toBe("Gekopieerd")
  })

  it("prefers the link's own url, falls back to the code, and shares only where it can", async () => {
    Object.defineProperty(navigator, "share", {
      value: undefined,
      configurable: true,
    })
    delete (navigator as { share?: unknown }).share
    const el = await mount(<ReferralLink link={link} />)
    expect(el.querySelector("input")!.value).toBe("AAAA-BBBB-CCCC")
    expect(el.querySelectorAll("button")).toHaveLength(1)
    act(() => root?.unmount())
    host?.remove()

    const share = vi.fn(async () => undefined)
    Object.defineProperty(navigator, "share", {
      value: share,
      configurable: true,
    })
    const el2 = await mount(
      <ReferralLink
        link={{ ...link, url: "https://own.test/x" }}
        url="https://ignored.test"
        shareTitle="Join me"
      />,
    )
    expect(el2.querySelector("input")!.value).toBe("https://own.test/x")
    const buttons = el2.querySelectorAll("button")
    expect(buttons).toHaveLength(2)
    await act(async () => buttons[1]!.click())
    expect(share).toHaveBeenCalledWith({
      title: "Join me",
      text: undefined,
      url: "https://own.test/x",
    })
  })
})
