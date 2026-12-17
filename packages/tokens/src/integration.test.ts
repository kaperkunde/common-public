import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"

import { startStub, type Stub } from "../stub/server.mjs"
import { createTokenApi } from "./browser-api"
import { isTokenError } from "./errors"
import { createTokenCenter, type TokenCenter } from "./server/client"
import {
  callIdFromHeaders,
  chargeFromHeaders,
  gatewayConfig,
  gatewayHeaders,
  parseTrailer,
} from "./server/gateway"
import { nodeHandler } from "./server/node"
import { tokenRoutes } from "./server/routes"
import { tokenErrorOf } from "./server/error-of"
import { webhookRoute } from "./server/webhook"
import type { WebhookEvent } from "./types"

const SECRET = "whsec_integration"
let stub: Stub
let center: TokenCenter
let received: WebhookEvent[] = []
let hookServer: Server
let hookUrl = ""

const control = (path: string, body: unknown = {}) =>
  fetch(`${stub.url}/stub/${path}`, {
    method: "POST",
    body: JSON.stringify(body),
  }).then((r) => r.json())

beforeAll(async () => {
  // The app's webhook endpoint, a real server, for the stub to post to.
  const route = webhookRoute({
    secret: SECRET,
    handlers: Object.fromEntries(
      [
        "grant.received",
        "purchase.completed",
        "purchase.refunded",
        "purchase.refund_failed",
        "balance.low",
        "balance.empty",
        "autorefill.failed",
        "grant.expired",
        "waitlist.accepted",
        "waitlist.joined",
        "waitlist.digest",
        "invite.send",
        "referral.qualified",
      ].map((t) => [t, (e: WebhookEvent) => void received.push(e)]),
    ),
  })
  hookServer = createServer(nodeHandler(route))
  await new Promise<void>((ok) => hookServer.listen(0, ok))
  hookUrl = `http://localhost:${(hookServer.address() as AddressInfo).port}/hook`
  stub = await startStub({
    port: 0,
    key: "tk_test_integration",
    webhookUrl: hookUrl,
    webhookSecret: SECRET,
    unitOne: "credit",
    unitMany: "credits",
  })
  center = createTokenCenter({
    baseUrl: stub.url,
    apiKey: "tk_test_integration",
  })
})

afterAll(async () => {
  await stub.close()
  await new Promise((ok) => hookServer.close(ok))
})

beforeEach(async () => {
  stub.reset()
  received = []
  await control("mode", {
    down: false,
    providerError: false,
    fail: null,
  })
})

const until = async (check: () => boolean) => {
  for (let i = 0; i < 100 && !check(); i++)
    await new Promise((r) => setTimeout(r, 20))
  expect(check()).toBe(true)
}

describe("against the stub", () => {
  it("reads the app, the models, a new user's balance with the unit", async () => {
    const app = await center.app()
    expect(app.unit).toEqual({
      one: "credit",
      many: "credits",
      perDollar: 1_000_000,
    })
    expect((await center.models()).map((m) => m.id)).toContain(
      "claude-sonnet-5-5",
    )
    const b = await center.balance("u1")
    expect(b.availableMicros).toBe(5_000_000)
    expect(b.known).toBe(false)
  })

  it("serves a voice's sample as mp3, and not_found for a voice it does not have", async () => {
    const sample = (id: string) =>
      fetch(`${stub.url}/api/v1/voices/${id}/sample`, {
        headers: { "x-api-key": "tk_test_integration" },
      })
    const found = await sample("stub-voice")
    expect(found.status).toBe(200)
    expect(found.headers.get("content-type")).toBe("audio/mpeg")
    expect((await found.arrayBuffer()).byteLength).toBeGreaterThan(0)
    const missing = await sample("no-such-voice")
    expect(missing.status).toBe(404)
    expect(missing.headers.get("x-token-error")).toBe("not_found")
  })

  it("rejects a wrong app key as unauthenticated", async () => {
    const wrong = createTokenCenter({
      baseUrl: stub.url,
      apiKey: "tk_test_other",
    })
    expect(await wrong.balance("u1").catch((e) => e.code)).toBe(
      "unauthenticated",
    )
  })

  it("charges a gateway call from the headers, and the ledger agrees with the correlation id", async () => {
    const config = gatewayConfig({
      baseUrl: stub.url,
      apiKey: "tk_test_integration",
      user: "u1",
      attribution: {
        purpose: "dj",
        activity: "Telling Åsa",
        correlation: "usage_1",
      },
    })
    const response = await fetch(`${config.baseURL}/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": config.apiKey,
        ...config.headers,
      },
      body: JSON.stringify({
        model: "claude-sonnet-5-5",
        max_tokens: 10,
        messages: [{ role: "user", content: "hi" }],
      }),
    })
    expect(response.status).toBe(200)
    const charge = chargeFromHeaders(response.headers)!
    expect(charge).toMatchObject({
      source: "tokens",
      costMicros: 600,
      feeMicros: 120,
      chargedMicros: 720,
    })
    const page = await center.calls("u1", { correlation: "usage_1" })
    expect(page.calls).toHaveLength(1)
    expect(page.calls[0]!.callId).toBe(charge.callId)
    expect(page.calls[0]!.attribution.activity).toBe("Telling Åsa")
    expect(page.totals.chargedMicros).toBe(720)
    const one = await center.call(charge.callId, { wait: 1 })
    expect(one.status).toBe("charged")
    expect((await center.balance("u1")).availableMicros).toBe(5_000_000 - 720)
  })

  it("streams, then finds the charge through the trailer and through the call", async () => {
    const headers = gatewayHeaders({ user: "u1", trailer: true })
    const response = await fetch(`${stub.url}/v1/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": "tk_test_integration",
        ...headers,
      },
      body: JSON.stringify({
        model: "claude-sonnet-5-5",
        max_tokens: 10,
        stream: true,
        messages: [],
      }),
    })
    const callId = callIdFromHeaders(response.headers)!
    const trailer = parseTrailer<{ callId: string; chargedMicros: number }>(
      await response.text(),
    )
    expect(trailer?.callId).toBe(callId)
    expect((await center.call(callId)).chargedMicros).toBe(
      trailer?.chargedMicros,
    )
  })

  it("maps an empty wallet and a provider failure the way tokenErrorOf reads an SDK error", async () => {
    await control("balance", { userId: "u1", purchasedMicros: 0 })
    const post = () =>
      fetch(`${stub.url}/v1/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": "tk_test_integration",
          ...gatewayHeaders({ user: "u1" }),
        },
        body: JSON.stringify({
          model: "claude-sonnet-5-5",
          max_tokens: 10,
          messages: [],
        }),
      })
    const empty = await post()
    expect(empty.status).toBe(402)
    const asSdkError = {
      statusCode: empty.status,
      responseHeaders: Object.fromEntries(empty.headers),
      responseBody: await empty.text(),
    }
    expect(tokenErrorOf(asSdkError)).toMatchObject({
      code: "insufficient_balance",
      status: 402,
    })
    expect(tokenErrorOf(asSdkError)?.action).toBe("buy_tokens")

    await control("balance", { userId: "u1", purchasedMicros: 5_000_000 })
    await control("mode", { providerError: true })
    const failed = await post()
    expect(
      tokenErrorOf({
        statusCode: failed.status,
        responseHeaders: Object.fromEntries(failed.headers),
        responseBody: await failed.text(),
      })?.code,
    ).toBe("provider_error")
  })

  it("simulates provider refusals, and a voice that falls back", async () => {
    await control("mode", { fail: "out_of_credit" })
    const chat = () =>
      fetch(`${stub.url}/v1/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": "tk_test_integration",
          ...gatewayHeaders({ user: "u1" }),
        },
        body: JSON.stringify({
          model: "claude-sonnet-5-5",
          max_tokens: 10,
          messages: [],
        }),
      })
    const out = await chat()
    expect(out.status).toBe(503)
    expect(out.headers.get("x-should-retry")).toBe("false")
    const refused = tokenErrorOf({
      statusCode: 503,
      responseHeaders: Object.fromEntries(out.headers),
      responseBody: await out.text(),
    })
    expect(refused?.code).toBe("provider_out_of_credit")
    expect(refused?.detail.provider).toBe("anthropic")
    expect(refused?.detail.model).toBe("claude-sonnet-5-5")
    expect(refused?.retryable).toBe(false)

    await control("mode", { fail: "rate_limited" })
    const slow = await chat()
    expect(slow.status).toBe(429)
    expect(slow.headers.get("retry-after")).toBe("7")
    await control("mode", { fail: "overloaded" })
    const busy = await chat()
    expect(busy.status).toBe(503)
    expect(
      tokenErrorOf({
        statusCode: 503,
        responseHeaders: Object.fromEntries(busy.headers),
        responseBody: await busy.text(),
      })?.code,
    ).toBe("provider_overloaded")

    // Speech does not fail: it falls to the app's other voice and says which.
    const spoken = await center.speech({ user: "u1" }, { input: "Hi" })
    expect(spoken.voiceFallback).toBe("stub-voice-eleven")
    await control("mode", { fail: null })
    const plain = await center.speech({ user: "u1" }, { input: "Hi" })
    expect(plain.voiceFallback).toBeNull()
  })

  it("exposes the call on a provider failure, through the client and tokenErrorOf", async () => {
    await control("mode", { providerError: true })
    const response = await fetch(`${stub.url}/v1/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": "tk_test_integration",
        ...gatewayHeaders({ user: "u1" }),
      },
      body: JSON.stringify({
        model: "claude-sonnet-5-5",
        max_tokens: 10,
        messages: [],
      }),
    })
    expect(response.status).toBe(502)
    const failure = tokenErrorOf({
      statusCode: 502,
      responseHeaders: Object.fromEntries(response.headers),
      responseBody: await response.text(),
    })
    expect(failure?.code).toBe("provider_error")
    expect(failure?.callId).toMatch(/^call_/)
    expect(response.headers.get("x-token-call-id")).toBe(failure?.callId)
  })

  it("fails closed when the stub says it is down, and when it is gone", async () => {
    await control("mode", { down: true })
    expect(await center.balance("u1").catch((e) => e.code)).toBe(
      "center_unavailable",
    )
    const gone = createTokenCenter({
      baseUrl: "http://127.0.0.1:1",
      apiKey: "k",
      timeoutMs: 500,
    })
    expect(await gone.balance("u1").catch((e) => e.code)).toBe(
      "center_unavailable",
    )
  })

  it("speaks: audio bytes with the characters and the charge", async () => {
    const out = await center.speech(
      { user: "u1", attribution: { purpose: "voice" } },
      { input: "Hello there" },
    )
    expect(out.audio.byteLength).toBe(5004)
    expect(out.chars).toBe(11)
    expect(out.charge?.chargedMicros).toBeGreaterThan(0)
  })

  it("answers audio that is real MP3 frames, and a null own endpoint as 200", async () => {
    const out = await center.speech({ user: "u9" }, { input: "Hi" })
    const b = out.audio
    expect(b.byteLength % 417).toBe(0)
    for (let i = 0; i < b.byteLength; i += 417) {
      expect(b[i]).toBe(0xff)
      expect(b[i + 1]! & 0xe0).toBe(0xe0)
    }
    expect(out.contentType).toBe("audio/mpeg")
    const raw = await fetch(`${stub.url}/api/v1/users/u9/own-endpoint`, {
      headers: { authorization: "Bearer tk_test_integration" },
    })
    expect(raw.status).toBe(200)
    expect(await raw.json()).toBeNull()
  })

  it("carries the app's packs, the tool choice and the cache split", async () => {
    expect((await center.app()).purchaseOptions.packsCents).toEqual([
      500, 1000, 2500, 5000,
    ])
    expect((await center.salePrices()).options.packsOnly).toBe(false)
    const own = await center.saveOwnEndpoint("u1", {
      baseUrl: "https://llm.example/v1",
      models: ["m"],
      capabilities: ["tools"],
      toolChoice: "required",
      monthlyTokenLimit: null,
      order: "own_then_tokens",
    })
    expect(own.toolChoice).toBe("required")
    expect((await center.calls("u1")).totals).toHaveProperty(
      "cacheWrite5mTokens",
    )
  })

  it("routes by the user's order, with the capability fallback", async () => {
    expect(
      (await center.route({ userId: "u1", model: "claude-sonnet-5-5" })).source,
    ).toBe("tokens")
    await center.saveOwnEndpoint("u1", {
      baseUrl: "https://llm.example/v1",
      apiKey: "sk-abcd1234",
      models: ["m1"],
      capabilities: ["streaming"],
      monthlyTokenLimit: null,
      order: "own_only",
    })
    const own = await center.ownEndpoint("u1")
    expect(own).toMatchObject({ hasKey: true, keyHint: "1234" })
    expect(JSON.stringify(own)).not.toContain("sk-abcd1234")
    expect(
      (await center.route({ userId: "u1", model: "claude-sonnet-5-5" })).source,
    ).toBe("own")
    const voice = await center.route({
      userId: "u1",
      model: "claude-sonnet-5-5",
      needs: ["voice"],
    })
    expect(voice).toMatchObject({ source: "tokens" })
    expect(voice.fallback?.reason).toBe("capability")
  })

  it("receives signed webhooks: a grant, a purchase through checkout, and an expiry", async () => {
    await control("grant", { userId: "u1", micros: 8_000_000, reason: "drop" })
    await until(() => received.some((e) => e.type === "grant.received"))

    const session = await center.checkout("u1", {
      currency: "eur",
      amountCents: 1000,
      successUrl: "http://localhost/done?p={PURCHASE_ID}",
      cancelUrl: "http://localhost/no",
    })
    expect(session.creditMicros).toBe(8_264_462) // 1000 cents at 121 cents per dollar
    const redirect = await fetch(session.url, { redirect: "manual" })
    expect(redirect.status).toBe(303)
    expect(redirect.headers.get("location")).toBe(
      `http://localhost/done?p=${session.purchaseId}`,
    )
    await until(() => received.some((e) => e.type === "purchase.completed"))
    expect((await center.purchase("u1", session.purchaseId)).status).toBe(
      "paid",
    )
    const history = await center.history("u1")
    expect(history.entries.map((e) => e.type)).toEqual(["purchase", "grant"])

    const lot = (await center.balance("u1")).lots[0]!
    await control("expire", { lotId: lot.id })
    await until(() => received.some((e) => e.type === "grant.expired"))
  })

  it("lists purchases and refunds unspent credit through the center client, once per key, with the webhook", async () => {
    const session = await center.checkout("u1", {
      currency: "eur",
      amountCents: 1000,
      successUrl: "http://localhost/done",
      cancelUrl: "http://localhost/no",
    })
    await fetch(session.url, { redirect: "manual" })
    const credit = session.creditMicros

    const before = await center.purchases("u1")
    expect(before.purchases).toHaveLength(1)
    expect(before.purchases[0]).toMatchObject({
      id: session.purchaseId,
      refundableCreditMicros: credit,
      refundedCents: 0,
    })
    expect(before.purchases[0]!.refundableCents).toBe(1000)

    const part = await center.refund(
      "u1",
      session.purchaseId,
      { creditMicros: Math.floor(credit / 2) },
      { idempotencyKey: "k1" },
    )
    expect(part).toMatchObject({ status: "succeeded", initiatedBy: "app" })
    expect(part.amountCents).toBe(500)
    // The same key is the same refund, not a second.
    const again = await center.refund(
      "u1",
      session.purchaseId,
      { creditMicros: Math.floor(credit / 2) },
      { idempotencyKey: "k1" },
    )
    expect(again.id).toBe(part.id)
    await until(() => received.some((e) => e.type === "purchase.refunded"))
    const after = (await center.purchases("u1")).purchases[0]!
    expect(after.refundedCents).toBe(500)

    const tooMuch = await center
      .refund(
        "u1",
        session.purchaseId,
        { creditMicros: credit },
        { idempotencyKey: "k2" },
      )
      .catch((e) => e)
    expect(isTokenError(tooMuch, "refund_amount_invalid")).toBe(true)
    expect(tooMuch.refundableCreditMicros).toBe(after.refundableCreditMicros)

    await control("mode", { refundRefused: true })
    const refused = await center
      .refund("u1", session.purchaseId, {}, { idempotencyKey: "k3" })
      .catch((e) => e)
    expect(isTokenError(refused, "refund_refused_by_processor")).toBe(true)
    await control("mode", { refundRefused: false })

    const rest = await center.refund(
      "u1",
      session.purchaseId,
      {},
      { idempotencyKey: "k4" },
    )
    expect(rest.amountCents).toBe(500)
    const none = await center
      .refund("u1", session.purchaseId, {}, { idempotencyKey: "k5" })
      .catch((e) => e)
    expect(isTokenError(none, "refund_not_available")).toBe(true)
    expect(none.refundableCreditMicros).toBe(0)

    const types = (await center.history("u1")).entries.map((e) => e.type)
    expect(types.filter((t) => t === "refund")).toHaveLength(2)
    expect(
      (await center.purchase("other", session.purchaseId).catch((e) => e)).code,
    ).toBe("not_found")
  })

  it("carries the buyer's own currency on purchases and refunds when the stub is asked to", async () => {
    await control("mode", { presentment: { currency: "cad", rate: 1.5 } })
    try {
      const session = await center.checkout("u-cad", {
        currency: "eur",
        amountCents: 1000,
        successUrl: "http://localhost/done",
        cancelUrl: "http://localhost/no",
      })
      await fetch(session.url, { redirect: "manual" })
      const p = (await center.purchases("u-cad")).purchases[0]!
      expect(p).toMatchObject({
        presentmentCurrency: "cad",
        presentmentTotalCents: 1500,
        refundablePresentmentCents: 1500,
      })
      const r = await center.refund(
        "u-cad",
        session.purchaseId,
        { creditMicros: Math.floor(session.creditMicros / 2) },
        { idempotencyKey: "kc1" },
      )
      expect(r).toMatchObject({
        amountCents: 500,
        presentmentCurrency: "cad",
        presentmentAmountCents: 750,
      })
    } finally {
      await control("mode", { presentment: null })
    }
  })

  it("is mounted through tokenRoutes, which serves the browser client with only a session", async () => {
    const routes = tokenRoutes(center, {
      origin: "http://localhost",
      userOf: (r) =>
        r.headers.get("cookie") === "session=ok"
          ? { id: "browser-user", email: "b@example.com" }
          : null,
    })
    const app = createServer(nodeHandler(routes))
    await new Promise<void>((ok) => app.listen(0, ok))
    try {
      const base = `http://localhost:${(app.address() as AddressInfo).port}/api/tokens`
      const withSession = (init: RequestInit = {}) => ({
        ...init,
        headers: { ...init.headers, cookie: "session=ok" },
      })
      const balance = (await (
        await fetch(`${base}/balance`, withSession())
      ).json()) as { userId: string; availableMicros: number }
      expect(balance).toMatchObject({
        userId: "browser-user",
        availableMicros: 5_000_000,
      })
      expect((await fetch(`${base}/balance`)).status).toBe(401)

      const api = createTokenApi({
        basePath: base,
        fetch: ((url: string, init: RequestInit) =>
          fetch(url, {
            ...init,
            headers: { ...init.headers, cookie: "session=ok" },
          })) as typeof fetch,
      })
      const session = await api.checkout({
        currency: "usd",
        amountCents: 500,
        returnPath: "/ai/tokens",
      })
      expect(session.url).toContain("/stub/checkout/")
      expect(await api.ownEndpoint()).toBeNull()
      // A purchase of one's own, paid at the stand-in's checkout, refunded from the browser.
      await fetch(session.url, { redirect: "manual" })
      const mine = await api.purchases()
      expect(mine.purchases[0]!.refundableCents).toBe(500)
      const refunded = await api.refund(
        mine.purchases[0]!.id,
        {},
        "browser-key-1",
      )
      expect(refunded.status).toBe("succeeded")
      expect(refunded.amountCents).toBe(500)
      const refill = await api.setAutoRefill({
        enabled: false,
        thresholdMicros: 1_000_000,
        amountCents: 2000,
        currency: "eur",
        monthlyMaxCents: 8000,
      })
      expect(refill.amountCents).toBe(2000)
      const error = await api
        .setAutoRefill({
          enabled: true,
          thresholdMicros: 1,
          amountCents: 1000,
          currency: "eur",
          monthlyMaxCents: 5000,
        })
        .catch((e) => e)
      expect(isTokenError(error, "no_card")).toBe(true)
      expect((await center.upsertUser("browser-user", {})).email).toBe(
        "b@example.com",
      )
    } finally {
      await new Promise((ok) => app.close(ok))
    }
  })
})

describe("the stub's waiting list", () => {
  it("joins once, holds, and accepts with a signed webhook then the bonus grant", async () => {
    await control("waitlist/bonus", {
      bonus: [
        { provider: "anthropic", micros: 5_000_000 },
        { provider: "openai", micros: 0 },
      ],
    })
    const first = await center.joinWaitlist({
      email: "  Ann@Example.com ",
      externalId: "auth_ann",
      emailVerified: true,
      source: "signup",
      details: { platform: "web" },
    })
    expect(first.created).toBe(true)
    expect(first.entry).toMatchObject({
      email: "ann@example.com",
      status: "waiting",
      via: null,
      externalId: "auth_ann",
      bonus: [],
    })
    const again = await center.joinWaitlist({ email: "ann@example.com" })
    expect(again.created).toBe(false)
    expect(again.entry.id).toBe(first.entry.id)
    expect(
      (await center.findWaitlistEntry({ externalId: "auth_ann" }))?.id,
    ).toBe(first.entry.id)
    expect(
      await center.findWaitlistEntry({ email: "nobody@example.com" }),
    ).toBe(null)

    await control("waitlist/accept", { entryId: first.entry.id })
    await until(() => received.some((e) => e.type === "grant.received"))
    const types = received.map((e) => e.type)
    expect(types.indexOf("waitlist.accepted")).toBeLessThan(
      types.indexOf("grant.received"),
    )
    const accepted = received.find((e) => e.type === "waitlist.accepted")
    expect(accepted).toMatchObject({
      data: {
        userId: "auth_ann",
        entry: { id: first.entry.id, status: "accepted", via: "admin" },
        bonus: [{ provider: "anthropic", micros: 5_000_000 }],
      },
    })
    const grant = received.find((e) => e.type === "grant.received")
    expect(grant?.data).toMatchObject({
      userId: "auth_ann",
      waitlist: { entryId: first.entry.id, via: "admin", welcomeMail: true },
    })
    const entry = await center.waitlistEntry(first.entry.id)
    expect(entry.bonus[0]!.grantId).toBeTruthy()
    expect((await center.balance("auth_ann")).grantsMicros).toBe(5_000_000)
    // A second accept changes and sends nothing more.
    received = []
    await control("waitlist/accept", { entryId: first.entry.id })
    await new Promise((r) => setTimeout(r, 100))
    expect(received).toEqual([])
  })

  it("forgets an entry by id, by externalId and by address, and says not_found after", async () => {
    const a = await center.joinWaitlist({ email: "a@example.com" })
    const b = await center.joinWaitlist({
      email: "b@example.com",
      externalId: "auth_b",
    })
    await center.joinWaitlist({ email: "c@example.com" })
    await center.deleteWaitlistEntry({ entryId: a.entry.id })
    await center.deleteWaitlistEntry({ externalId: "auth_b" })
    await center.deleteWaitlistEntry({ email: "C@example.com" })
    expect((await center.listWaitlist()).entries).toEqual([])
    await expect(
      center.deleteWaitlistEntry({ entryId: a.entry.id }),
    ).rejects.toMatchObject({ status: 404, code: "not_found" })
    await expect(
      center.deleteWaitlistEntry({ externalId: "auth_b" }),
    ).rejects.toMatchObject({ status: 404 })
    expect(b.entry.id).toBeTruthy()
  })

  it("reports a bypass and an open list as accepted, with the default bonus and no webhook", async () => {
    await control("waitlist/bonus", {
      bonus: [{ provider: "anthropic", micros: 1_000_000 }],
    })
    const bypass = await center.joinWaitlist({
      email: "bo@example.com",
      externalId: "auth_bo",
      admitted: { via: "invite" },
    })
    expect(bypass.entry).toMatchObject({ status: "accepted", via: "invite" })
    expect(bypass.entry.bonus).toHaveLength(1)
    await control("waitlist/mode", { mode: "open" })
    const open = await center.joinWaitlist({
      email: "cy@example.com",
      externalId: "auth_cy",
    })
    expect(open.entry).toMatchObject({ status: "accepted", via: "open" })
    await until(
      () => received.filter((e) => e.type === "grant.received").length === 2,
    )
    expect(received.some((e) => e.type === "waitlist.accepted")).toBe(false)
  })

  it("sends sign-up alerts only to an app that opted in, and the controls send them on demand", async () => {
    await center.joinWaitlist({ email: "quiet@example.com" })
    await new Promise((r) => setTimeout(r, 100))
    expect(received).toEqual([])

    await control("waitlist/mode", { signupMail: true })
    const { entry } = await center.joinWaitlist({
      email: "loud@example.com",
      externalId: "auth_loud",
      displayName: "Lou",
    })
    await until(() => received.some((e) => e.type === "waitlist.joined"))
    expect(received[0]).toMatchObject({
      type: "waitlist.joined",
      data: {
        userId: "auth_loud",
        entry: { id: entry.id, email: "loud@example.com" },
        waiting: 2,
      },
    })

    received = []
    await control("waitlist/alert", { test: true })
    await control("waitlist/alert", { digest: true, count: 25 })
    await until(() => received.length === 2)
    expect(received[0]).toMatchObject({
      type: "waitlist.joined",
      data: { test: true, entry: { email: "sample@example.com" } },
    })
    expect(received[1]).toMatchObject({
      type: "waitlist.digest",
      data: { userId: null, count: 25 },
    })
  })

  it("rejects, lists, pages, imports and refuses a clashing id", async () => {
    const a = await center.joinWaitlist({ email: "a@example.com" })
    await center.joinWaitlist({ email: "b@example.com", externalId: "x1" })
    await control("waitlist/reject", { entryId: a.entry.id })
    expect((await center.waitlistEntry(a.entry.id)).status).toBe("rejected")
    const waiting = await center.listWaitlist({ status: "waiting" })
    expect(waiting.entries.map((e) => e.email)).toEqual(["b@example.com"])
    const paged = await center.listWaitlist({ limit: 1 })
    expect(paged.entries).toHaveLength(1)
    expect(paged.next).toBe("1")
    expect(
      (await center.listWaitlist({ limit: 1, cursor: paged.next! })).next,
    ).toBe(null)
    const clash = await center
      .joinWaitlist({ email: "a@example.com", externalId: "x1" })
      .catch((e) => e)
    expect(isTokenError(clash, "conflict")).toBe(true)
    const bad = await center.joinWaitlist({ email: "nope" }).catch((e) => e)
    expect(isTokenError(bad, "invalid_request")).toBe(true)
    const imported = await center.importWaitlist({
      entries: [
        { email: "old@example.com", joinedAt: "2026-01-02T03:04:05.000Z" },
        { email: "a@example.com" },
        { email: "member@example.com", admitted: { via: "import" } },
      ],
    })
    expect(imported).toMatchObject({ created: 2, updated: 1 })
    expect(imported.entries[0]!.joinedAt).toBe("2026-01-02T03:04:05.000Z")
    expect(imported.entries[2]).toMatchObject({
      status: "accepted",
      via: "import",
      bonus: [],
    })
    expect(received).toEqual([])
  })

  it("renames a user and keeps the old id as an alias", async () => {
    await center.upsertUser("old-id", { email: "z@example.com" })
    await control("grant", {
      userId: "old-id",
      provider: "anthropic",
      micros: 7,
    })
    await center.upsertUser("other", { email: "Z@example.com" })
    const r = await center.renameUser("old-id", {
      to: "new-id",
      email: "z@example.com",
    })
    expect(r.status).toBe("renamed")
    expect(r.user?.userId).toBe("new-id")
    expect(r.sameEmail).toEqual(["other"])
    expect((await center.balance("old-id")).userId).toBe("new-id")
    expect((await center.balance("new-id")).grantsMicros).toBe(7)
    expect((await center.renameUser("old-id", { to: "new-id" })).status).toBe(
      "already",
    )
    expect((await center.renameUser("ghost", { to: "ghost2" })).status).toBe(
      "absent",
    )
    const clash = await center
      .renameUser("other", { to: "new-id" })
      .catch((e) => e)
    expect(isTokenError(clash, "conflict")).toBe(true)
  })
})

describe("the stub's invite codes and referrals", () => {
  const join = (email: string, invite?: string, externalId?: string) =>
    center.joinWaitlist({ email, invite, externalId, emailVerified: true })

  it("lets a code in once per person, keeps the count and says why one fails", async () => {
    const made = (await control("invites", {
      code: "straw-hats",
      maxUses: 1,
    })) as { codeId: string; code: string }
    expect(made.code).toBe("STRAWHATS")
    const check = await center.checkInvite("straw hats")
    expect(check).toMatchObject({ ok: true, kind: "code", personal: false })

    const a = await join("a@example.com", "Straw-Hats")
    expect(a.entry).toMatchObject({
      status: "accepted",
      via: "invite",
      inviteCodeId: made.codeId,
    })
    expect(a.invite).toMatchObject({ status: "used", kind: "code" })
    // The same person again costs nothing.
    const again = await join("a@example.com", "STRAWHATS")
    expect(again.invite).toMatchObject({
      status: "not_needed",
      codeId: made.codeId,
    })
    // The only use is gone; the join itself still works.
    const b = await join("b@example.com", "STRAWHATS")
    expect(b.entry.status).toBe("waiting")
    expect(b.invite).toEqual({ status: "refused", reason: "used_up" })
    expect(await center.checkInvite("STRAWHATS")).toEqual({
      ok: false,
      reason: "used_up",
    })
    expect((await join("c@example.com", "NOPE1234")).invite).toEqual({
      status: "refused",
      reason: "unknown",
    })
    expect((await join("d@example.com")).invite).toBeUndefined()
  })

  it("locks a personal code to its address and refuses expired and withdrawn ones", async () => {
    await control("invites", { code: "PERSONAL1", email: "me@example.com" })
    await control("invites", {
      code: "OLDCODE1",
      expiresAt: "2020-01-01T00:00:00.000Z",
    })
    await control("invites", { code: "GONECODE", revokedAt: "2020-01-01" })
    expect((await join("you@example.com", "PERSONAL1")).invite).toEqual({
      status: "refused",
      reason: "other_address",
    })
    expect(
      await center.checkInvite("PERSONAL1", "me@example.com"),
    ).toMatchObject({ ok: true, personal: true })
    expect((await join("me@example.com", "PERSONAL1")).entry.status).toBe(
      "accepted",
    )
    expect((await join("x@example.com", "OLDCODE1")).invite).toEqual({
      status: "refused",
      reason: "expired",
    })
    expect((await join("y@example.com", "GONECODE")).invite).toEqual({
      status: "refused",
      reason: "withdrawn",
    })
  })

  it("makes referral links, counts the allowance, pauses and resumes a link", async () => {
    expect(await center.referralProgram()).toBe(null)
    await expect(center.referralLink({ userId: "u1" })).rejects.toMatchObject({
      status: 404,
    })
    await control("referrals/program", {
      allowance: 2,
      admits: true,
      qualifyOn: "join",
    })
    expect(await center.referralProgram()).toMatchObject({
      allowance: 2,
      admits: true,
      qualifyOn: "join",
    })
    const first = await center.referralLink({
      userId: "u1",
      scope: "g1",
      label: "Guild One",
    })
    const second = await center.referralLink({ userId: "u1", scope: "g1" })
    expect(second.link.codeId).toBe(first.link.codeId)
    expect(first.link).toMatchObject({
      scope: "g1",
      label: "Guild One",
      active: true,
      personal: false,
    })
    expect(first.allowance).toMatchObject({ allowance: 2, used: 0, left: 2 })
    expect(await center.checkInvite(first.link.code)).toMatchObject({
      ok: true,
      kind: "referral",
      ownerId: "u1",
      scope: "g1",
      label: "Guild One",
    })

    const friend = await join("f@example.com", first.link.code, "u2")
    expect(friend.entry).toMatchObject({ status: "accepted", via: "referral" })
    expect(friend.invite).toMatchObject({ status: "used", kind: "referral" })
    expect(
      (await join("self@example.com", first.link.code, "u1")).invite,
    ).toEqual({ status: "refused", reason: "own_code" })

    const personal = await center.referralLink({
      userId: "u1",
      email: "p@example.com",
    })
    expect(personal.link).toMatchObject({
      personal: true,
      email: "p@example.com",
    })
    expect(personal.allowance).toMatchObject({ used: 2, left: 0 })
    expect((await join("g@example.com", first.link.code, "u3")).invite).toEqual(
      { status: "refused", reason: "no_allowance" },
    )
    await expect(
      center.referralLink({ userId: "u1", email: "q@example.com" }),
    ).rejects.toMatchObject({ status: 409 })
    await control("referrals/allowance", { userId: "u1", allowance: null })
    expect((await center.referralLinks("u1")).allowance).toMatchObject({
      allowance: null,
      left: null,
    })

    expect(
      await center.setReferralLinkActive({
        userId: "u1",
        scope: "g1",
        active: false,
      }),
    ).toEqual({ changed: 1 })
    expect((await join("h@example.com", first.link.code, "u4")).invite).toEqual(
      {
        status: "refused",
        reason: "withdrawn",
      },
    )
    await center.setReferralLinkActive({ userId: "u1", active: true })
    expect(
      (await join("h@example.com", first.link.code, "u4")).invite,
    ).toMatchObject({ status: "used" })
    expect(await center.referralStats("u1", "g1")).toMatchObject({ joined: 2 })
  })

  it("qualifies on the join with a monthly cap, and tells the app", async () => {
    await control("referrals/program", {
      allowance: null,
      admits: true,
      qualifyOn: "join",
      creditCapPerMonth: 1,
    })
    const { link } = await center.referralLink({ userId: "r1" })
    await join("a@example.com", link.code, "f1")
    await join("b@example.com", link.code, "f2")
    await until(
      () =>
        received.filter((e) => e.type === "referral.qualified").length === 2,
    )
    const events = received.filter((e) => e.type === "referral.qualified")
    expect(events.map((e) => e.data)).toMatchObject([
      { credited: true, firstForReferred: true },
      { credited: false, firstForReferred: true },
    ])
    expect(await center.referralStats("r1")).toEqual({
      joined: 2,
      qualified: 2,
      credited: 1,
    })
  })

  it("records a referral without a join, qualifies on the app's word and forgets a person", async () => {
    await control("referrals/program", {
      allowance: 5,
      admits: true,
      qualifyOn: "app",
      creditCapPerMonth: 10,
    })
    const { link } = await center.referralLink({ userId: "r1", scope: "s1" })
    const code = await center.recordReferral({
      code: link.code,
      referredId: "f1",
    })
    expect(code).toMatchObject({
      outcome: { status: "used", kind: "referral" },
      referral: {
        referrerId: "r1",
        referredId: "f1",
        status: "joined",
        scope: "s1",
      },
      admitted: false,
    })
    expect(
      (await center.recordReferral({ code: link.code, referredId: "f1" }))
        .outcome.status,
    ).toBe("not_needed")
    const friend = await center.recordReferral({
      referrerId: "r1",
      referredId: "f2",
      scope: "s2",
      email: "f2@example.com",
      emailVerified: true,
      admit: { via: "friend" },
    })
    expect(friend).toMatchObject({
      outcome: { status: "used" },
      admitted: true,
      entry: { status: "accepted", via: "friend" },
    })
    expect(
      (await center.recordReferral({ referrerId: "f9", referredId: "f9" }))
        .outcome,
    ).toEqual({ status: "refused", reason: "own_code" })

    expect(
      (await center.qualifyReferrals({ referredId: "f1", scopes: ["other"] }))
        .referrals,
    ).toEqual([])
    const done = await center.qualifyReferrals({
      referredId: "f1",
      scopes: ["s1"],
    })
    expect(done.referrals[0]).toMatchObject({
      status: "qualified",
      credited: true,
      firstForReferred: true,
    })
    await until(() => received.some((e) => e.type === "referral.qualified"))
    expect(
      (await center.listReferrals({ referrerId: "r1", status: "qualified" }))
        .referrals,
    ).toHaveLength(1)
    expect(
      (await center.listReferrals({ referredId: "f2" })).referrals,
    ).toHaveLength(1)

    // Forgetting a friend drops what they received; forgetting the referrer nulls those they made.
    expect(await center.forgetReferrals("f1")).toEqual({
      links: 0,
      received: 1,
      made: 0,
    })
    expect(await center.forgetReferrals("r1")).toEqual({
      links: 1,
      received: 0,
      made: 1,
    })
    expect(
      (await center.listReferrals({ referredId: "f2" })).referrals[0],
    ).toMatchObject({ referrerId: null })
  })

  it("imports codes, referrals and allowances twice without doubling", async () => {
    const request = {
      codes: [
        {
          code: "Imported-One",
          maxUses: 5,
          uses: 2,
          redemptions: [{ email: "a@example.com", redeemedAt: "2026-01-01" }],
        },
        {
          code: "aB3dEfGhJkMn",
          maxUses: null,
          uses: 0,
          owner: { userId: "o1", scope: "g1", label: "G" },
        },
      ],
      referrals: [
        {
          referrerId: "o1",
          referredId: "f1",
          scope: "g1",
          via: "link",
          joinedAt: "2026-01-02",
          qualifiedAt: "2026-01-03",
          credited: true,
        },
      ],
      allowances: [{ userId: "o1", allowance: null }],
    }
    const first = await center.importInvites(request)
    expect(first).toMatchObject({
      created: 2,
      referrals: 1,
      allowances: 1,
      refused: [],
    })
    const second = await center.importInvites(request)
    expect(second).toMatchObject({ created: 0, updated: 2, referrals: 0 })
    // Lookup is by canonical form, so a mixed-case link still works.
    expect(await center.checkInvite("ab3defghjkmn")).toMatchObject({
      ok: true,
      ownerId: "o1",
    })
    expect((await center.referralLinks("o1", "g1")).links).toHaveLength(1)
    expect(await center.referralStats("o1")).toMatchObject({
      joined: 1,
      qualified: 1,
      credited: 1,
    })
    // The same canonical code in another campaign is refused and reported.
    const clash = await center.importInvites({
      codes: [{ code: "IMPORTED-ONE", campaign: "Other", maxUses: 1, uses: 0 }],
    })
    expect(clash.refused).toEqual([
      { code: "IMPORTED-ONE", reason: "canonical collision" },
    ])
  })

  it("sends invite.send for a personal code when the admin asks", async () => {
    const made = (await control("invites", {
      code: "SENDME12",
      email: "to@example.com",
    })) as { codeId: string }
    await control("invites/send", { codeId: made.codeId })
    await until(() => received.some((e) => e.type === "invite.send"))
    expect(received.find((e) => e.type === "invite.send")?.data).toMatchObject({
      codeId: made.codeId,
      code: "SENDME12",
      email: "to@example.com",
    })
  })
})
