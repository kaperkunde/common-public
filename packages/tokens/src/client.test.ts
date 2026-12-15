import { describe, expect, it, vi } from "vitest"

import { TokenCenterError } from "./errors"
import { createTokenCenter } from "./server/client"

const ok = (body: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  })

function center(fetchImpl: typeof fetch, extra = {}) {
  return createTokenCenter({
    baseUrl: "https://c.test/",
    apiKey: "tk_test_k",
    fetch: fetchImpl,
    ...extra,
  })
}

describe("createTokenCenter", () => {
  it("sends the app key, the encoded user and the query, and returns the parsed body", async () => {
    const fetchImpl = vi.fn(async () => ok({ userId: "a/b" }))
    const c = center(fetchImpl as unknown as typeof fetch)
    await c.calls("a/b", { limit: 5, scope: "p1", job: undefined })
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ]
    expect(url).toBe("https://c.test/api/v1/users/a%2Fb/calls?limit=5&scope=p1")
    expect((init.headers as Record<string, string>).authorization).toBe(
      "Bearer tk_test_k",
    )
    expect(init.method).toBe("GET")
  })

  it("posts JSON and an idempotency key", async () => {
    const fetchImpl = vi.fn(async () =>
      ok({ purchaseId: "p" }, { status: 201 }),
    )
    await center(fetchImpl as unknown as typeof fetch).checkout(
      "u1",
      {
        currency: "eur",
        amountCents: 1000,
        successUrl: "https://a/ok",
        cancelUrl: "https://a/no",
      },
      { idempotencyKey: "k1" },
    )
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    const headers = init.headers as Record<string, string>
    expect(headers["idempotency-key"]).toBe("k1")
    expect(headers["content-type"]).toBe("application/json")
    expect(JSON.parse(init.body as string).amountCents).toBe(1000)
  })

  it("sends a speech request's language in the body", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(new Uint8Array([1, 2]), {
          status: 200,
          headers: { "content-type": "audio/mpeg", "x-token-chars": "7" },
        }),
    )
    const out = await center(fetchImpl as unknown as typeof fetch).speech(
      { user: "u1" },
      { input: "de tuin", language: "nl-NL" },
    )
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ]
    expect(url).toBe("https://c.test/v1/audio/speech")
    expect(JSON.parse(init.body as string)).toEqual({
      input: "de tuin",
      language: "nl-NL",
    })
    expect(out.chars).toBe(7)
  })

  it("throws the center's own error with its code, status and detail", async () => {
    const c = center((async () =>
      ok(
        {
          error: {
            code: "purchase_too_small",
            message: "Too small.",
            minimumCents: 500,
          },
        },
        { status: 400 },
      )) as typeof fetch)
    const error = await c
      .checkout("u", {
        currency: "eur",
        amountCents: 1,
        successUrl: "",
        cancelUrl: "",
      })
      .catch((e) => e)
    expect(error).toBeInstanceOf(TokenCenterError)
    expect(error.code).toBe("purchase_too_small")
    expect(error.status).toBe(400)
    expect(error.detail.minimumCents).toBe(500)
  })

  it("fails closed: no answer, a timeout, a 5xx page and unreadable JSON are all center_unavailable", async () => {
    const refused = center((async () => {
      throw new TypeError("fetch failed")
    }) as typeof fetch)
    expect((await refused.balance("u").catch((e) => e)).code).toBe(
      "center_unavailable",
    )

    const slow = center(
      ((_url: string, init: RequestInit) =>
        new Promise((_, reject) =>
          init.signal!.addEventListener("abort", () =>
            reject(init.signal!.reason),
          ),
        )) as unknown as typeof fetch,
      { timeoutMs: 20 },
    )
    const timedOut = await slow.balance("u").catch((e) => e)
    expect(timedOut.code).toBe("center_unavailable")
    expect(timedOut.message).toMatch(/in time/)

    const page = center(
      (async () =>
        new Response("<html>502</html>", { status: 502 })) as typeof fetch,
    )
    expect((await page.balance("u").catch((e) => e)).code).toBe(
      "center_unavailable",
    )

    const garbled = center(
      (async () => new Response("not json", { status: 200 })) as typeof fetch,
    )
    expect((await garbled.balance("u").catch((e) => e)).code).toBe(
      "center_unavailable",
    )
  })

  it("answers null for an own endpoint that is not saved, and waits for a call within a longer timeout", async () => {
    const none = center((async () =>
      ok(
        { error: { code: "not_found", message: "No." } },
        { status: 404 },
      )) as typeof fetch)
    expect(await none.ownEndpoint("u")).toBeNull()

    const fetchImpl = vi.fn(async () => ok({ callId: "c1" }))
    await center(fetchImpl as unknown as typeof fetch, {
      timeoutMs: 1000,
    }).call("c1", { wait: 99 })
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe(
      "https://c.test/api/v1/calls/c1?wait=30",
    )
  })

  it("refuses to be made without a key or asked about nobody", () => {
    expect(() =>
      createTokenCenter({ baseUrl: "https://c.test", apiKey: "" }),
    ).toThrow()
    expect(() => center(fetch).balance("")).toThrow()
  })

  it("lists purchases and refunds one with the caller's idempotency key", async () => {
    const refund = {
      id: "ref_1",
      purchaseId: "pur 1",
      status: "pending",
      creditMicros: 4_000_000,
      amountCents: 400,
      currency: "eur",
      initiatedBy: "app",
      failure: null,
      createdAt: "2026-11-24T10:00:00.000Z",
      settledAt: null,
    }
    const fetchImpl = vi.fn(async (url: string) =>
      url.endsWith("/refund")
        ? ok(refund, { status: 202 })
        : ok({ purchases: [], nextCursor: null }),
    )
    const c = center(fetchImpl as unknown as typeof fetch)
    await c.purchases("u1", { limit: 10, cursor: "x" })
    const made = await c.refund(
      "u1",
      "pur 1",
      { creditMicros: 4_000_000 },
      { idempotencyKey: "k-1" },
    )
    expect(made.status).toBe("pending")
    const [listUrl] = fetchImpl.mock.calls[0] as unknown as [string]
    expect(listUrl).toBe(
      "https://c.test/api/v1/users/u1/purchases?limit=10&cursor=x",
    )
    const [url, init] = fetchImpl.mock.calls[1] as unknown as [
      string,
      RequestInit,
    ]
    expect(url).toBe("https://c.test/api/v1/users/u1/purchases/pur%201/refund")
    expect(init.method).toBe("POST")
    expect((init.headers as Record<string, string>)["idempotency-key"]).toBe(
      "k-1",
    )
    expect(JSON.parse(init.body as string)).toEqual({ creditMicros: 4_000_000 })
    expect(() => c.refund("u1", "p", {}, { idempotencyKey: "" })).toThrow(
      /idempotencyKey/,
    )
  })

  it("throws the refund refusals with what is refundable, typed", async () => {
    const c = center((async () =>
      ok(
        {
          error: {
            code: "refund_amount_invalid",
            message: "Too much.",
            refundableCreditMicros: 2_500_000,
          },
        },
        { status: 400 },
      )) as typeof fetch)
    const e = (await c
      .refund("u1", "p", { creditMicros: 9 }, { idempotencyKey: "k" })
      .catch((x) => x)) as TokenCenterError
    expect(e.code).toBe("refund_amount_invalid")
    expect(e.status).toBe(400)
    expect(e.refundableCreditMicros).toBe(2_500_000)

    const wait = center((async () =>
      ok(
        {
          error: {
            code: "refund_not_available",
            message: "A call is running.",
            action: "wait",
            retryAfterSeconds: 3,
          },
        },
        { status: 409 },
      )) as typeof fetch)
    const w = (await wait
      .refund("u1", "p", {}, { idempotencyKey: "k" })
      .catch((x) => x)) as TokenCenterError
    expect(w.code).toBe("refund_not_available")
    expect(w.action).toBe("wait")
    expect(w.detail.retryAfterSeconds).toBe(3)
  })

  it("joins the waiting list, finds an entry and imports a backfill", async () => {
    const entry = { id: "wl_1", email: "a@b.c" }
    const fetchImpl = vi.fn(async (url: string) =>
      ok(
        url.includes("/import")
          ? { created: 1, updated: 0, entries: [entry] }
          : url.includes("?")
            ? { entries: [entry], next: null }
            : { entry, created: true },
      ),
    )
    const c = center(fetchImpl as unknown as typeof fetch)
    const joined = await c.joinWaitlist({ email: "a@b.c", source: "signup" })
    expect(joined.created).toBe(true)
    const found = await c.findWaitlistEntry({ externalId: "u 1" })
    expect(found).toEqual(entry)
    await c.findWaitlistEntry({ email: "a@b.c" })
    await c.listWaitlist({ status: "waiting", limit: 5 })
    await c.waitlistEntry("wl/1")
    await c.importWaitlist({ entries: [{ email: "a@b.c" }] })
    const calls = fetchImpl.mock.calls as unknown as [string, RequestInit][]
    expect(calls.map(([url, init]) => `${init.method} ${url}`)).toEqual([
      "POST https://c.test/api/v1/waitlist",
      "GET https://c.test/api/v1/waitlist?externalId=u+1&limit=1",
      "GET https://c.test/api/v1/waitlist?email=a%40b.c&limit=1",
      "GET https://c.test/api/v1/waitlist?status=waiting&limit=5",
      "GET https://c.test/api/v1/waitlist/wl%2F1",
      "POST https://c.test/api/v1/waitlist/import",
    ])
    expect(JSON.parse(calls[0]![1].body as string)).toEqual({
      email: "a@b.c",
      source: "signup",
    })
  })

  it("answers null when no waiting-list entry matches", async () => {
    const c = center((async () =>
      ok({ entries: [], next: null })) as typeof fetch)
    expect(await c.findWaitlistEntry({ email: "x@y.z" })).toBeNull()
    await expect(c.findWaitlistEntry({ email: "" })).rejects.toThrow()
  })

  it("deletes a waiting-list entry by id, externalId or address, and refuses an empty one", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }))
    const c = center(fetchImpl as unknown as typeof fetch)
    await c.deleteWaitlistEntry({ entryId: "wl/1" })
    await c.deleteWaitlistEntry({ externalId: "u 1" })
    await c.deleteWaitlistEntry({ email: "a@b.c" })
    const calls = fetchImpl.mock.calls as unknown as [string, RequestInit][]
    expect(calls.map(([url, init]) => `${init.method} ${url}`)).toEqual([
      "DELETE https://c.test/api/v1/waitlist/wl%2F1",
      "DELETE https://c.test/api/v1/waitlist?externalId=u+1",
      "DELETE https://c.test/api/v1/waitlist?email=a%40b.c",
    ])
    await expect(c.deleteWaitlistEntry({ entryId: "" })).rejects.toThrow()
    await expect(c.deleteWaitlistEntry({ email: "" })).rejects.toThrow()
  })

  it("surfaces a 404 from a waiting-list delete as a not_found error", async () => {
    const c = center(
      (async () =>
        new Response(
          JSON.stringify({
            error: {
              code: "not_found",
              message: "No such waiting-list entry.",
            },
          }),
          { status: 404, headers: { "content-type": "application/json" } },
        )) as typeof fetch,
    )
    await expect(
      c.deleteWaitlistEntry({ entryId: "wl_x" }),
    ).rejects.toMatchObject({ status: 404, code: "not_found" })
  })

  it("renames a user", async () => {
    const fetchImpl = vi.fn(async () =>
      ok({ status: "renamed", user: null, sameEmail: [] }),
    )
    const c = center(fetchImpl as unknown as typeof fetch)
    const r = await c.renameUser("old/id", { to: "new", email: "a@b.c" })
    expect(r.status).toBe("renamed")
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ]
    expect(url).toBe("https://c.test/api/v1/users/old%2Fid/rename")
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body as string)).toEqual({
      to: "new",
      email: "a@b.c",
    })
  })
})

describe("invite codes and referrals", () => {
  const run = async (
    call: (c: ReturnType<typeof center>) => Promise<unknown>,
    answer: unknown = {},
  ) => {
    const fetchImpl = vi.fn(async () => ok(answer))
    await call(center(fetchImpl as unknown as typeof fetch))
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ]
    return {
      url,
      method: init.method,
      body: init.body ? JSON.parse(init.body as string) : undefined,
    }
  }

  it("checks a code with the address, and never without a code", async () => {
    expect(await run((c) => c.checkInvite("AB-12", "a@b.c"))).toMatchObject({
      url: "https://c.test/api/v1/invites/check?code=AB-12&email=a%40b.c",
      method: "GET",
    })
    expect((await run((c) => c.checkInvite("AB-12"))).url).toBe(
      "https://c.test/api/v1/invites/check?code=AB-12",
    )
    expect(() => center(vi.fn() as never).checkInvite("")).toThrow()
  })

  it("imports, and passes `invite` through a join", async () => {
    expect(
      await run((c) => c.importInvites({ codes: [], allowances: [] })),
    ).toMatchObject({
      url: "https://c.test/api/v1/invites/import",
      method: "POST",
      body: { codes: [], allowances: [] },
    })
    expect(
      (await run((c) => c.joinWaitlist({ email: "a@b.c", invite: "X" }))).body,
    ).toEqual({ email: "a@b.c", invite: "X" })
  })

  it("reaches every referral path", async () => {
    expect(await run((c) => c.referralProgram(), null)).toMatchObject({
      url: "https://c.test/api/v1/referrals/program",
    })
    expect((await run((c) => c.referralLinks("u/1", "g1"))).url).toBe(
      "https://c.test/api/v1/referrals/links?userId=u%2F1&scope=g1",
    )
    expect(
      await run((c) => c.referralLink({ userId: "u", email: "a@b.c" })),
    ).toMatchObject({
      url: "https://c.test/api/v1/referrals/links",
      method: "POST",
      body: { userId: "u", email: "a@b.c" },
    })
    expect(
      await run((c) =>
        c.setReferralLinkActive({ userId: "u", scope: "g", active: false }),
      ),
    ).toMatchObject({
      url: "https://c.test/api/v1/referrals/links/active",
      body: { active: false },
    })
    expect(
      await run((c) => c.recordReferral({ referrerId: "a", referredId: "b" })),
    ).toMatchObject({
      url: "https://c.test/api/v1/referrals",
      method: "POST",
    })
    expect(
      await run((c) => c.qualifyReferrals({ referredId: "b", scopes: ["g"] })),
    ).toMatchObject({
      url: "https://c.test/api/v1/referrals/qualify",
      body: { scopes: ["g"] },
    })
    expect(
      (await run((c) => c.listReferrals({ referrerId: "a", limit: 5 }))).url,
    ).toBe("https://c.test/api/v1/referrals?referrerId=a&limit=5")
    expect((await run((c) => c.referralStats("a"))).url).toBe(
      "https://c.test/api/v1/referrals/stats?userId=a",
    )
    expect(await run((c) => c.forgetReferrals("u/1"))).toMatchObject({
      url: "https://c.test/api/v1/referrals/users/u%2F1",
      method: "DELETE",
    })
  })
})
