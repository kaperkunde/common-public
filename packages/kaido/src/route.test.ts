import { resetRateLimits } from "@kaperkunde/security"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { createKaido } from "./client"
import type { Person } from "./report"
import { createReportRoute, type ReportRouteOptions } from "./route"
import { createFakeKaido } from "./testing"

const account: Person = {
  kind: "account",
  id: "u1",
  email: "sam@example.org",
  emailConfirmed: true,
}

const setup = (
  person: Person | null,
  options: Partial<ReportRouteOptions> = {},
  anonymous = true,
) => {
  const fake = createFakeKaido({ anonymous })
  const kaido = createKaido({
    url: fake.url,
    key: fake.key,
    fetch: fake.fetch,
    tries: 1,
    log: () => {},
  })
  const route = createReportRoute({ kaido, who: () => person, ...options })
  const post = async (
    body: unknown,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; body: Record<string, unknown> }> => {
    const response = await route.POST(
      new Request("https://app.example/api/report", {
        method: "POST",
        headers: {
          "sec-fetch-site": "same-origin",
          "x-forwarded-for": "192.0.2.1",
          ...headers,
        },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
    )
    return { status: response.status, body: await response.json() }
  }
  return { fake, route, post }
}

beforeEach(() => resetRateLimits())

describe("GET", () => {
  const get = (route: ReturnType<typeof createReportRoute>) =>
    route
      .GET(new Request("https://app.example/api/report"))
      .then((response) => response.json())

  it("says whether it is on and who is asking", async () => {
    expect(await get(setup(account).route)).toEqual({
      enabled: true,
      signedIn: true,
    })
    expect(await get(setup({ kind: "visitor", id: "g" }).route)).toEqual({
      enabled: true,
      signedIn: false,
    })
    const off = createKaido({ url: undefined, key: undefined })
    const { route, post } = setup(account, { kaido: off })
    expect(await get(route)).toEqual({ enabled: false, signedIn: false })
    expect((await post({ text: "x" })).status).toBe(503)
  })
})

describe("POST", () => {
  it("files for an account with its own address, not the typed one", async () => {
    const { fake, post } = setup(account, {
      metadata: () => ({ appVersion: "1.2" }),
      hide: async () => ["Anna"],
      page: (path) => path.replace(/^\/c\/[^/]+/, "/c/:code"),
    })
    expect(
      await post({
        text: "Anna is stuck",
        email: "boss@example.org",
        page: "/c/SECRET?x=1",
        emailTrusted: true,
      }),
    ).toEqual({ status: 200, body: { ok: true } })
    expect(fake.reports).toEqual([
      {
        reporter: "user:u1",
        text: "[hidden] is stuck",
        email: "sam@example.org",
        emailTrusted: true,
        metadata: { source: "person", page: "/c/:code", appVersion: "1.2" },
      },
    ])
  })

  it("files for a visitor, whose address is never trusted or shown", async () => {
    const { fake, post } = setup(null)
    await post({ text: "x", email: "sam@example.org" })
    expect(fake.reports[0]).toMatchObject({
      reporter: expect.stringMatching(/^visitor:[0-9a-f]{32}$/),
      email: "sam@example.org",
      emailTrusted: false,
    })
    expect(JSON.stringify(fake.reports)).not.toContain("192.0.2.1")
  })

  it("gives `who` and `hide` the body", async () => {
    const who = vi.fn(() => null)
    const { post } = setup(null, { who })
    await post({ text: "x", teamId: "r1" })
    expect(who).toHaveBeenCalledWith(
      expect.any(Request),
      expect.objectContaining({ teamId: "r1" }),
    )
  })

  it.each([
    ["not json", "text"],
    [[], "text"],
    [{ text: " \u0000 " }, "text"],
    [{ text: "x".repeat(10_001) }, "text"],
    ["x".repeat(70_000), "text"],
    [{ text: "x", email: "nope" }, "email"],
  ])("refuses %#", async (body, field) => {
    const { fake, post } = setup(null)
    expect(await post(body)).toMatchObject({
      status: 400,
      body: { ok: false, code: "INVALID", field },
    })
    expect(fake.requests).toHaveLength(0)
  })

  it("refuses another site, unless the app allows the request", async () => {
    const cross = { "sec-fetch-site": "cross-site" }
    expect((await setup(account).post({ text: "x" }, cross)).status).toBe(403)
    const { post } = setup(account, { allow: () => true })
    expect((await post({ text: "x" }, cross)).status).toBe(200)
  })

  it("limits a person, without using up their address", async () => {
    const { fake, post } = setup(account, {
      limits: { address: { max: 11, windowMs: 1000 } },
    })
    for (let i = 0; i < 10; i++)
      expect((await post({ text: "x" })).status).toBe(200)
    for (let i = 0; i < 5; i++)
      expect((await post({ text: "x" })).status).toBe(429)
    expect(fake.reports).toHaveLength(10)
    const other = setup(
      { kind: "visitor", id: "g" },
      {
        limits: { address: { max: 11, windowMs: 1000 } },
      },
    )
    expect((await other.post({ text: "x" })).status).toBe(200)
    expect((await other.post({ text: "x" })).status).toBe(429)
  })

  it("limits an address, whoever is behind it", async () => {
    let n = 0
    const { post } = setup(null, {
      who: () => ({ kind: "visitor", id: `g${n++}` }),
    })
    const statuses = []
    for (let i = 0; i < 41; i++)
      statuses.push((await post({ text: "x" })).status)
    expect(statuses.filter((status) => status === 200)).toHaveLength(40)
    expect(statuses[40]).toBe(429)
  })

  it("gives the person's count back when sending fails", async () => {
    const { fake, post } = setup(account)
    for (let i = 0; i < 11; i++) {
      fake.answerNext({ status: 500 })
      expect((await post({ text: "x" })).status).toBe(503)
    }
    expect((await post({ text: "x" })).status).toBe(200)
  })

  it("asks a visitor for an address when Kaido takes no anonymous report", async () => {
    const { post } = setup(null, {}, false)
    expect(await post({ text: "x" })).toMatchObject({
      status: 400,
      body: { field: "email" },
    })
    expect((await post({ text: "x", email: "a@example.org" })).status).toBe(200)
    const nobody = setup({ ...account, email: null }, {}, false)
    expect((await nobody.post({ text: "x" })).status).toBe(403)
  })

  it("takes logs only where the app says so", async () => {
    const logs = [
      { name: "app.log", text: `${"line\n".repeat(20_000)}sam@example.org` },
      { name: "no text" },
      null,
      "x",
    ]
    const off = setup(account)
    expect((await off.post({ text: "x", logs })).body.field).toBe("text")
    await off.post({ text: "x", logs: [{ name: "a", text: "b" }] })
    expect(off.fake.reports[0]).not.toHaveProperty("logs")

    const on = setup(account, { logs: true })
    expect((await on.post({ text: "x", logs })).status).toBe(200)
    expect(on.fake.reports[0]!.logs).toEqual([
      { name: "app.log", text: `${"line\n".repeat(20_000)}[address]` },
    ])
    for (const bad of ["x", {}, 1, null])
      expect((await on.post({ text: "x", logs: bad })).status).toBe(200)
  })

  it("takes 1 MiB of line breaks, and refuses what is far more", async () => {
    const { fake, post } = setup(account, { logs: true })
    const log = (size: number) => ({
      text: "x",
      logs: [{ name: "a", text: `x${"\n".repeat(size)}y` }],
    })
    expect((await post(log(1024 * 1024 - 2))).status).toBe(200)
    expect(fake.reports[0]!.logs).toHaveLength(1)
    expect(await post(log(1_200_000))).toMatchObject({
      status: 400,
      body: { code: "INVALID", field: "logs" },
    })
  })

  it("sends nothing when the words to hide cannot be had", async () => {
    const { fake, post } = setup(account, {
      hide: () => Promise.reject(new Error("db")),
    })
    await expect(post({ text: "x" })).rejects.toThrow("db")
    expect(fake.requests).toHaveLength(0)
  })
})
