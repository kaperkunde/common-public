import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { startStub, type Stub } from "../stub/server.mjs"

let stub: Stub

beforeAll(async () => {
  stub = await startStub({ port: 0 })
})
afterAll(() => stub.close())

const call = (path: string, init: RequestInit = {}) =>
  fetch(`${stub.url}${path}`, {
    ...init,
    headers: {
      authorization: "Bearer app_key",
      "content-type": "application/json",
    },
  })

describe("the stub's statistics routes", () => {
  it("accepts events, drops invalid ones and repeated ids, and shows what arrived", async () => {
    const event = {
      id: "e1",
      host: "plek.je",
      kind: "pageview",
      path: "/",
      visitor: "ab",
    }
    const res = await call("/api/v1/stats/events", {
      method: "POST",
      body: JSON.stringify({ events: [event, event, { nonsense: true }] }),
    })
    expect(res.status).toBe(202)
    expect(await res.json()).toMatchObject({
      accepted: 1,
      dropped: 2,
      reasons: { invalid: 1, duplicate: 1 },
    })
    const seen = (await (await fetch(`${stub.url}/stub/stats`)).json()) as {
      events: Array<{ path: string }>
    }
    expect(seen.events).toHaveLength(1)
  })

  it("keeps the funnels an app declares", async () => {
    const funnels = [{ key: "signup", name: "Sign-up", steps: [] }]
    const put = await call("/api/v1/stats/config", {
      method: "PUT",
      body: JSON.stringify({ funnels }),
    })
    expect(((await put.json()) as { funnels: unknown[] }).funnels).toEqual(
      funnels,
    )
    const got = await call("/api/v1/stats/config")
    expect(((await got.json()) as { pages: unknown }).pages).toEqual({
      home: [],
      lead: [],
      ignore: [],
    })
  })

  it("refuses a call without a key", async () => {
    const res = await fetch(`${stub.url}/api/v1/stats/events`, {
      method: "POST",
      body: "{}",
    })
    expect(res.status).toBe(401)
  })
})
