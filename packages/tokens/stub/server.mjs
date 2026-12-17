// Token Center contract stub (contract v1). Plain Node >= 22, no dependencies.
// In-memory wallet; canned or forwarded provider answers; signed webhooks. Not the center.
// `startStub(options)` starts one; `tokens-stub` (cli.mjs) is the command line. Kept in sync with
// the contract (types.ts / openapi.yaml): see the package README, "Testing against the stub".
import { createServer } from "node:http"
import { createHmac, randomBytes } from "node:crypto"

/**
 * Start a stand-in Token Center. Options map onto the `TOKENS_STUB_*` environment variables
 * (an option wins over its variable): port (0 = any free port), key, webhookUrl, webhookSecret,
 * upstream {anthropic, openai, own}, extraModels, startMicros, feeBps, unitOne, unitMany, reply.
 * Resolves to {url, port, close(), reset()}.
 */
export function startStub(options = {}) {
  const set = (name, value) =>
    value === undefined || value === null
      ? {}
      : { [name]: Array.isArray(value) ? value.join(",") : String(value) }
  const env = {
    ...process.env,
    ...set("TOKENS_STUB_PORT", options.port),
    ...set("TOKENS_STUB_KEY", options.key),
    ...set("TOKENS_STUB_WEBHOOK_URL", options.webhookUrl),
    ...set("TOKENS_STUB_WEBHOOK_SECRET", options.webhookSecret),
    ...set("TOKENS_STUB_ANTHROPIC_UPSTREAM", options.upstream?.anthropic),
    ...set("TOKENS_STUB_OPENAI_UPSTREAM", options.upstream?.openai),
    ...set("TOKENS_STUB_OWN_UPSTREAM", options.upstream?.own),
    ...set("TOKENS_STUB_EXTRA_MODELS", options.extraModels),
    ...set("TOKENS_STUB_START_MICROS", options.startMicros),
    ...set("TOKENS_STUB_FEE_BPS", options.feeBps),
    ...set("TOKENS_STUB_UNIT_ONE", options.unitOne),
    ...set("TOKENS_STUB_UNIT_MANY", options.unitMany),
    ...set("TOKENS_STUB_REPLY", options.reply),
    ...set("TOKENS_STUB_PACKS", options.packsCents),
    ...set("TOKENS_STUB_PACKS_ONLY", options.packsOnly),
    ...set("TOKENS_STUB_FAIL", options.fail),
  }
  const timers = new Set()
  let PORT = Number(env.TOKENS_STUB_PORT ?? 4100)
  const KEY = env.TOKENS_STUB_KEY || null // unset: any non-empty key is accepted
  const HOOK_URL = env.TOKENS_STUB_WEBHOOK_URL || null
  const HOOK_SECRET = env.TOKENS_STUB_WEBHOOK_SECRET ?? "whsec_stub"
  const UP = {
    anthropic: env.TOKENS_STUB_ANTHROPIC_UPSTREAM,
    openai: env.TOKENS_STUB_OPENAI_UPSTREAM,
  }
  const START = Number(env.TOKENS_STUB_START_MICROS ?? 5_000_000)
  const FEE_BPS = Number(env.TOKENS_STUB_FEE_BPS ?? 2000)
  const UNIT = {
    one: env.TOKENS_STUB_UNIT_ONE ?? "token",
    many: env.TOKENS_STUB_UNIT_MANY ?? "tokens",
    perDollar: 1_000_000,
  }
  const PRICE = {
    inputUsdPerM: "3",
    outputUsdPerM: "15",
    cacheReadUsdPerM: "0.3",
    cacheWriteUsdPerM: "3.75",
    cacheWrite1hUsdPerM: "6",
    longPromptTokens: null,
    longPromptFactor: null,
    fastFactor: null,
    effectiveFrom: "2026-01-01T00:00:00.000Z",
  }
  const MODELS = [
    {
      id: "claude-sonnet-5-5",
      displayName: "Claude Sonnet 5.5",
      provider: "anthropic",
      protocol: "anthropic",
    },
    {
      id: "claude-haiku-5-5",
      displayName: "Claude Haiku 5.5",
      provider: "anthropic",
      protocol: "anthropic",
    },
    {
      id: "gpt-5.5-mini",
      displayName: "GPT-5.5 mini",
      provider: "openai",
      protocol: "openai",
    },
    ...(env.TOKENS_STUB_EXTRA_MODELS ?? "")
      .split(",")
      .filter(Boolean)
      .map((id) => ({
        id,
        displayName: id,
        provider: "openai",
        protocol: "openai",
      })),
  ].map((m) => ({
    ...m,
    capabilities: ["tools", "streaming", "json"],
    contextTokens: 200000,
    price: PRICE,
  }))
  const VOICES = [
    {
      id: "stub-voice",
      name: "Stub voice",
      provider: "openai",
      usdPerMChars: "15",
      isDefault: true,
    },
    {
      id: "stub-voice-eleven",
      name: "Stub voice (ElevenLabs)",
      provider: "elevenlabs",
      usdPerMChars: "30",
      isDefault: false,
    },
  ]
  const SALE = [
    {
      currency: "eur",
      centsPerDollar: 121,
      taxBehavior: "inclusive",
      minimumCents: 500,
      effectiveFrom: PRICE.effectiveFrom,
    },
    {
      currency: "usd",
      centsPerDollar: 100,
      taxBehavior: "exclusive",
      minimumCents: 500,
      effectiveFrom: PRICE.effectiveFrom,
    },
  ]
  // Purchase options (contract PurchaseOptions): TOKENS_STUB_PACKS (cents, comma-separated, default
  // AJ's 500,1000,2500,5000) and TOKENS_STUB_PACKS_ONLY=true to allow only those.
  const OPTIONS = {
    packsCents: (env.TOKENS_STUB_PACKS ?? "500,1000,2500,5000")
      .split(",")
      .filter(Boolean)
      .map(Number),
    packsOnly: env.TOKENS_STUB_PACKS_ONLY === "true",
    minimumCents: 500,
    maximumCents: 100000,
  }
  const STATUS = {
    unauthenticated: 401,
    forbidden: 403,
    invalid_request: 400,
    unknown_user: 404,
    not_found: 404,
    unknown_model: 404,
    model_not_priced: 409,
    wrong_protocol: 400,
    insufficient_balance: 402,
    capability_unavailable: 402,
    byo_not_configured: 409,
    byo_failed: 502,
    byo_limit_reached: 402,
    provider_error: 502,
    provider_timeout: 504,
    provider_out_of_credit: 503,
    provider_rate_limited: 429,
    provider_overloaded: 503,
    rate_limited: 429,
    payments_unavailable: 503,
    purchase_too_small: 400,
    refund_not_available: 409,
    refund_amount_invalid: 400,
    refund_refused_by_processor: 409,
    no_card: 409,
    conflict: 409,
    center_unavailable: 503,
    internal_error: 500,
  }

  // A provider failure the test asked for: TOKENS_STUB_FAIL, POST /stub/mode {"fail"} or the request
  // header `x-stub-fail`: out_of_credit, rate_limited or overloaded (see the README).
  const FAIL_FROM_ENV = [
    "out_of_credit",
    "rate_limited",
    "overloaded",
  ].includes(env.TOKENS_STUB_FAIL)
    ? env.TOKENS_STUB_FAIL
    : null
  const FAILS = {
    out_of_credit: "provider_out_of_credit",
    rate_limited: "provider_rate_limited",
    overloaded: "provider_overloaded",
  }
  const PROVIDER_NAME = {
    anthropic: "Anthropic",
    openai: "OpenAI",
    elevenlabs: "ElevenLabs",
    orq: "Orq.ai",
  }

  let state
  const reset = () => {
    state = {
      users: new Map(),
      calls: [],
      purchases: new Map(),
      refunds: new Map(),
      // Waiting list: entries by id, the old ids a rename left behind, and the center's settings
      // for this app (`mode` waiting|open, the default `bonus` rows).
      waitlist: new Map(),
      aliases: new Map(),
      waitlistSettings: { mode: "waiting", bonus: [], signupMail: false },
      // Invite codes and referrals: codes by id, redemptions and referrals (a referral is a
      // redemption of a referral link), the app's one referral program and per-user allowances.
      codes: new Map(),
      redemptions: [],
      referrals: [],
      program: null,
      allowances: new Map(),
      // Statistics: every event an app posted and the funnels and pages it declared.
      stats: {
        events: [],
        config: { funnels: [], pages: { home: [], lead: [], ignore: [] } },
      },
      mode: {
        down: false,
        providerError: false,
        fail: FAIL_FROM_ENV,
      },
    }
  }
  reset()
  const now = () => new Date().toISOString()
  const id = (p) => `${p}_${randomBytes(12).toString("hex")}`

  // ------------------------------------------------------------------ wallet
  const user = (userId, email) => {
    userId = state.aliases.get(userId) ?? userId
    let u = state.users.get(userId)
    if (!u) {
      u = {
        userId,
        email: null,
        displayName: null,
        createdAt: now(),
        lastSeenAt: null,
        purchased: START,
        lots: [],
        own: null,
        order: "tokens_only",
        autoRefill: {
          enabled: false,
          thresholdMicros: 1_000_000,
          amountCents: 1000,
          currency: "eur",
          monthlyMaxCents: 5000,
          card: null,
          pending: false,
          failedAt: null,
        },
        history: [],
        low: false,
        empty: false,
      }
      state.users.set(userId, u)
    }
    if (email) u.email = email
    u.lastSeenAt = now()
    return u
  }
  const live = (lot) =>
    lot.remainingMicros > 0 && (!lot.expiresAt || lot.expiresAt > now())
  // Every lot is locked to one provider; soonest expiry first, none last, then by id.
  const lotsFor = (u, provider) =>
    u.lots
      .filter((l) => live(l) && l.provider === provider)
      .sort(
        (a, b) =>
          (a.expiresAt ?? "9").localeCompare(b.expiresAt ?? "9") ||
          a.id.localeCompare(b.id),
      )
  const grantsOf = (u) =>
    u.lots.filter(live).reduce((s, l) => s + l.remainingMicros, 0)
  const summary = (u) => ({
    availableMicros: u.purchased + grantsOf(u),
    purchasedMicros: u.purchased,
    grantsMicros: grantsOf(u),
  })
  const available = (u, provider) =>
    u.purchased +
    lotsFor(u, provider).reduce((s, l) => s + l.remainingMicros, 0)
  const balance = (u, known = true) => {
    const lots = u.lots.filter(live)
    const next = lots
      .filter((l) => l.expiresAt)
      .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt))[0]
    return {
      userId: u.userId,
      known,
      ...summary(u),
      byProvider: Object.fromEntries(
        ["anthropic", "openai", "elevenlabs", "orq"].map((p) => [
          p,
          available(u, p),
        ]),
      ),
      lots,
      nextExpiry: next
        ? { at: next.expiresAt, micros: next.remainingMicros }
        : null,
      unit: UNIT,
      feeBps: FEE_BPS,
      autoRefill: { enabled: u.autoRefill.enabled, pending: false },
    }
  }
  const crossings = (u) => {
    const a = summary(u).availableMicros
    if (a < 500_000 && !u.low) {
      u.low = true
      emit("balance.low", {
        userId: u.userId,
        thresholdMicros: 500_000,
        balance: summary(u),
      })
    } else if (a >= 500_000) u.low = false
    if (a <= 0 && !u.empty) {
      u.empty = true
      emit("balance.empty", { userId: u.userId, balance: summary(u) })
    } else if (a > 0) u.empty = false
  }
  const charge = (u, call, provider, costMicros) => {
    let rest = costMicros,
      fromGrants = 0
    for (const lot of call.source === "own" ? [] : lotsFor(u, provider)) {
      const take = Math.min(lot.remainingMicros, rest)
      lot.remainingMicros -= take
      lot.spentMicros += take
      fromGrants += take
      rest -= take
      if (!rest) break
    }
    const fee = Math.ceil((rest * FEE_BPS) / 10000)
    // Shortfall: absorbed by the center; purchased never goes below zero.
    const shortfall = Math.max(0, rest + fee - u.purchased)
    u.purchased = Math.max(0, u.purchased - rest - fee)
    Object.assign(call, {
      status: "charged",
      costMicros,
      feeMicros: fee,
      chargedMicros: fromGrants + rest + fee,
      fromGrantsMicros: fromGrants,
      fromPurchasedMicros: rest + fee,
      shortfallMicros: shortfall,
      balanceAfterMicros: summary(u).availableMicros,
      finishedAt: now(),
      latencyMs: Date.now() - call.t0,
    })
    crossings(u)
    return call
  }
  const usd = (usage) =>
    (usage.inputTokens - usage.cacheReadTokens - usage.cacheWriteTokens) * 3 +
    usage.cacheReadTokens * 0.3 +
    (usage.cacheWriteTokens - usage.cacheWrite1hTokens) * 3.75 +
    usage.cacheWrite1hTokens * 6 +
    usage.outputTokens * 15 +
    (usage.units?.tts_chars ?? 0) * 15
  const costOf = (usage) => Math.ceil(usd(usage)) // $/M × tokens = micros
  // Calls are keyed `callId` on the wire (CallCharge / CallRecord), never `id`.
  const publicCall = ({ t0: _t0, id: callId, ...c }) => ({ callId, ...c })

  // ------------------------------------------------------------------ refunds
  // Bought credit is spent oldest purchase first, so what is left of the wallet belongs to the
  // newest purchases: refundable is what of a purchase's credit lies inside `purchased`.
  const refundable = (u, purchase) => {
    let room = u.purchased
    const paid = [...state.purchases.values()]
      .filter((x) => x.userId === u.userId && x.purchase.status === "paid")
      .reverse()
    for (const x of paid) {
      const left = Math.min(
        x.purchase.creditMicros - (x.refundedCredit ?? 0),
        room,
      )
      if (x.purchase.id === purchase.id) return Math.max(0, left)
      room -= Math.max(0, left)
    }
    return 0
  }
  // `POST /stub/mode {"presentment":{"currency":"cad","rate":1.37}}`: every buyer paid in that
  // currency, so the presentment fields are set (a refund's by pro rata, as the center's are).
  const presentmentOf = (purchase) => {
    const p = state.mode.presentment
    if (!p || !p.currency || !(p.rate > 0)) return null
    const paid = purchase.totalCents ?? purchase.amountCents
    return { currency: p.currency, total: Math.round(paid * p.rate), paid }
  }
  const withRefundFigures = (u, purchase) => {
    const x = state.purchases.get(purchase.id)
    const left = refundable(u, purchase)
    const paid = purchase.totalCents ?? purchase.amountCents
    const pm = presentmentOf(purchase)
    const refundableCents =
      left <= 0
        ? 0
        : Number(
            (BigInt(paid) * BigInt((x.refundedCredit ?? 0) + left)) /
              BigInt(purchase.creditMicros),
          ) - (x.refundedCents ?? 0)
    return {
      ...purchase,
      ...(pm
        ? {
            presentmentCurrency: pm.currency,
            presentmentTotalCents: pm.total,
            refundablePresentmentCents: Math.floor(
              (pm.total * refundableCents) / pm.paid,
            ),
          }
        : {}),
      refundableCreditMicros: left,
      refundableCents:
        left <= 0
          ? 0
          : Number(
              (BigInt(paid) * BigInt((x.refundedCredit ?? 0) + left)) /
                BigInt(purchase.creditMicros),
            ) - (x.refundedCents ?? 0),
      refundedCreditMicros: x.refundedCredit ?? 0,
      refundedCents: x.refundedCents ?? 0,
    }
  }

  // ------------------------------------------------------------------ webhooks
  const sign = (body, t = Math.floor(Date.now() / 1000)) =>
    `t=${t},v1=${createHmac("sha256", HOOK_SECRET).update(`${t}.${body}`).digest("hex")}`
  const SIGNUP_ALERTS = new Set(["waitlist.joined", "waitlist.digest"])
  function emit(type, data) {
    const event = {
      id: id("evt"),
      type,
      createdAt: now(),
      appId: "app_stub",
      livemode: false,
      data,
    }
    if (!HOOK_URL) return event
    const body = JSON.stringify(event)
    const send = (attempt) =>
      fetch(HOOK_URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "token-signature": sign(body),
          "token-event-id": event.id,
        },
        body,
        signal: AbortSignal.timeout(10_000),
      })
        .then((r) => {
          if (!r.ok) throw new Error(String(r.status))
          // The center counts a 2xx without `token-handled: 1` as a failed attempt for the
          // sign-up alerts, so an app on an older package is not taken for one that mailed.
          if (SIGNUP_ALERTS.has(type) && r.headers.get("token-handled") !== "1")
            throw new Error("not handled")
        })
        .catch((e) => {
          if (attempt < 3) {
            const t = setTimeout(
              () => {
                timers.delete(t)
                send(attempt + 1)
              },
              1000 * 2 ** attempt,
            )
            t.unref?.()
            timers.add(t)
          } else console.error(`[stub] webhook ${type} dead: ${e.message}`)
        })
    send(0)
    return event
  }

  // ------------------------------------------------------------------ http helpers
  const readBody = (req) =>
    new Promise((ok, no) => {
      const b = []
      req.on("data", (c) => b.push(c))
      req.on("end", () => ok(Buffer.concat(b).toString("utf8")))
      req.on("error", no)
    })
  const json = (res, status, body, headers = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers })
    res.end(body === undefined ? "" : JSON.stringify(body))
  }
  const fail = (res, code, message, shape = "api", extra = {}) => {
    const detail = { code, message, ...extra }
    const body =
      shape === "anthropic"
        ? {
            type: "error",
            error: {
              type:
                code === "insufficient_balance"
                  ? "permission_error"
                  : "api_error",
              message,
            },
            token_center: detail,
          }
        : shape === "openai"
          ? { error: { message, type: code, code }, token_center: detail }
          : { error: detail }
    json(res, STATUS[code], body, {
      "x-token-error": code,
      ...(extra.callId ? { "x-token-call-id": extra.callId } : {}),
      ...(code === "provider_out_of_credit"
        ? { "x-should-retry": "false" }
        : {}),
      ...(extra.retryAfterSeconds !== undefined &&
      ["rate_limited", "provider_rate_limited", "provider_overloaded"].includes(
        code,
      )
        ? { "retry-after": String(extra.retryAfterSeconds) }
        : {}),
    })
  }
  const attribution = (req) =>
    Object.fromEntries(
      ["purpose", "activity", "scope", "job", "subject", "correlation"]
        .map((k) => [k, req.headers[`x-token-${k}`]])
        .filter(([, v]) => v)
        .map(([k, v]) => [k, decodeURIComponent(v).slice(0, 200)]),
    )
  const chargeHeaders = (c) => ({
    "x-token-call-id": c.id,
    "x-token-source": c.source,
    "x-token-model": c.model,
    "x-token-cost-micros": String(c.costMicros),
    "x-token-fee-micros": String(c.feeMicros),
    "x-token-charged-micros": String(c.chargedMicros),
    "x-token-balance-micros": String(c.balanceAfterMicros),
  })
  const zeroUsage = () => ({
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    cacheWrite1hTokens: 0,
    cacheWrite5mTokens: 0,
    totalTokens: 0,
  })
  const fromAnthropic = (u, x = {}) => {
    const read = x.cache_read_input_tokens ?? u.cacheReadTokens,
      write = x.cache_creation_input_tokens ?? u.cacheWriteTokens
    const input =
      x.input_tokens !== undefined
        ? x.input_tokens + read + write
        : u.inputTokens
    const output = x.output_tokens ?? u.outputTokens
    const write1h =
      x.cache_creation?.ephemeral_1h_input_tokens ?? u.cacheWrite1hTokens
    return {
      inputTokens: input,
      outputTokens: output,
      cacheReadTokens: read,
      cacheWriteTokens: write,
      cacheWrite1hTokens: write1h,
      cacheWrite5mTokens: write - write1h,
      totalTokens: input + output,
    }
  }
  const fromOpenAI = (x) => ({
    inputTokens: x.prompt_tokens ?? 0,
    outputTokens: x.completion_tokens ?? 0,
    cacheReadTokens: x.prompt_tokens_details?.cached_tokens ?? 0,
    cacheWriteTokens: 0,
    cacheWrite1hTokens: 0,
    cacheWrite5mTokens: 0,
    totalTokens: x.total_tokens ?? 0,
  })

  // ------------------------------------------------------------------ canned provider
  const sse = (res, events) => {
    for (const [event, data] of events)
      res.write(
        `${event ? `event: ${event}\n` : ""}data: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`,
      )
  }
  const TEXT = env.TOKENS_STUB_REPLY ?? "Stub reply."
  const cannedAnthropic = (body) => ({
    id: id("msg"),
    type: "message",
    role: "assistant",
    model: body.model,
    content: [{ type: "text", text: TEXT }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: {
      input_tokens: 100,
      output_tokens: 20,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
    },
  })
  const cannedAnthropicStream = (m) => [
    [
      "message_start",
      {
        type: "message_start",
        message: {
          ...m,
          content: [],
          stop_reason: null,
          usage: { ...m.usage, output_tokens: 1 },
        },
      },
    ],
    [
      "content_block_start",
      {
        type: "content_block_start",
        index: 0,
        content_block: { type: "text", text: "" },
      },
    ],
    [
      "content_block_delta",
      {
        type: "content_block_delta",
        index: 0,
        delta: { type: "text_delta", text: TEXT },
      },
    ],
    ["content_block_stop", { type: "content_block_stop", index: 0 }],
    [
      "message_delta",
      {
        type: "message_delta",
        delta: { stop_reason: "end_turn", stop_sequence: null },
        usage: { output_tokens: 20 },
      },
    ],
    ["message_stop", { type: "message_stop" }],
  ]
  const cannedOpenAI = (body) => ({
    id: id("chatcmpl"),
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: body.model,
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: TEXT },
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
  })
  const cannedOpenAIStream = (c) => {
    const base = {
      id: c.id,
      object: "chat.completion.chunk",
      created: c.created,
      model: c.model,
    }
    return [
      [
        null,
        {
          ...base,
          choices: [
            {
              index: 0,
              delta: { role: "assistant", content: TEXT },
              finish_reason: null,
            },
          ],
        },
      ],
      [
        null,
        { ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
      ],
      [null, { ...base, choices: [], usage: c.usage }],
      [null, "[DONE]"],
    ]
  }

  // Forward to an upstream fake (or real) provider; meter what it reports. Returns usage.
  async function forward(
    req,
    res,
    upstream,
    path,
    raw,
    protocol,
    stream,
    headers,
  ) {
    const up = await fetch(upstream.replace(/\/$/, "") + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer stub",
        "x-api-key": "stub",
        "anthropic-version": req.headers["anthropic-version"] ?? "2023-06-01",
      },
      body: raw,
    })
    if (!stream || !up.ok) {
      const text = await up.text()
      let usage = zeroUsage()
      try {
        const j = JSON.parse(text)
        usage =
          protocol === "anthropic"
            ? fromAnthropic(usage, j.usage)
            : fromOpenAI(j.usage ?? {})
      } catch {
        /* not JSON or no usage: stays zero */
      }
      return { status: up.status, text, usage, ok: up.ok }
    }
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      ...headers,
    })
    let usage = zeroUsage(),
      buf = ""
    for await (const chunk of up.body) {
      res.write(chunk)
      buf += Buffer.from(chunk).toString()
      const lines = buf.split("\n")
      buf = lines.pop()
      for (const line of lines)
        if (line.startsWith("data:")) {
          try {
            const j = JSON.parse(line.slice(5))
            if (protocol === "anthropic")
              usage = fromAnthropic(usage, j.message?.usage ?? j.usage)
            else if (j.usage) usage = fromOpenAI(j.usage)
          } catch {
            /* not JSON or no usage: stays zero */
          }
        }
    }
    return { status: 200, usage, ok: true, streamed: true }
  }

  // Real, playable audio: 12 MPEG-1 Layer III frames (128 kbps, 44.1 kHz, stereo, all-zero payload =
  // silence), about 0.3 s. Every decoder plays it; the length does not follow the text.
  const silentMp3 = () =>
    Buffer.concat(
      Array.from({ length: 12 }, () =>
        Buffer.concat([
          Buffer.from([0xff, 0xfb, 0x90, 0x00]),
          Buffer.alloc(413),
        ]),
      ),
    )

  // ------------------------------------------------------------------ waiting list
  const normaliseEmail = (email) =>
    String(email ?? "")
      .trim()
      .toLowerCase()
  const entryJson = (e) => ({
    id: e.id,
    email: e.email,
    emailVerified: e.emailVerified,
    externalId: e.externalId,
    walletUserId: e.walletUserId,
    displayName: e.displayName,
    source: e.source,
    details: e.details,
    status: e.status,
    via: e.via,
    joinedAt: e.joinedAt,
    decidedAt: e.decidedAt,
    bonus: e.bonus.map((b) => ({
      provider: b.provider,
      micros: b.micros,
      expiresAt: b.expiresAt,
      grantId: b.grantId,
    })),
    inviteCodeId: e.inviteCodeId ?? null,
  })
  const bonusRows = (rows) =>
    (rows ?? [])
      .filter((b) => b && b.micros > 0)
      .map((b) => ({
        provider: b.provider ?? "anthropic",
        micros: Number(b.micros),
        expiresAt: b.expiresAt ?? null,
        grantId: null,
      }))
  // Give each unsettled bonus row once the entry names a user, as `grant.received` with the
  // waiting-list marker (the center's `settleBonuses`).
  const settleBonuses = (e) => {
    const userId = e.walletUserId ?? e.externalId
    if (!userId) return
    for (const b of e.bonus) {
      if (b.grantId) continue
      const u = user(userId, e.emailVerified ? e.email : undefined)
      const lot = {
        id: id("lot"),
        kind: "grant",
        provider: b.provider,
        grantedMicros: b.micros,
        spentMicros: 0,
        remainingMicros: b.micros,
        expiresAt: b.expiresAt,
        reason: "Waiting-list bonus",
        createdAt: now(),
      }
      u.lots.push(lot)
      u.history.push({ type: "grant", at: lot.createdAt, lot })
      b.grantId = lot.id
      crossings(u)
      emit("grant.received", {
        userId: u.userId,
        source: "grant",
        lot,
        airdropId: null,
        waitlist: {
          entryId: e.id,
          via: e.via,
          welcomeMail: e.via === "admin",
        },
        balance: summary(u),
      })
    }
  }
  const touch = (e) => {
    e.updatedAt = now()
    e.seq = ++waitlistSeq
  }
  let waitlistSeq = 0
  const checkDetails = (details) => {
    if (details === undefined || details === null) return null
    if (typeof details !== "object" || Array.isArray(details)) return "details"
    const keys = Object.keys(details)
    if (keys.length > 10) return "details"
    for (const k of keys)
      if (
        k.length > 40 ||
        typeof details[k] !== "string" ||
        details[k].length > 2000
      )
        return `details.${k}`
    return null
  }
  const findByExternal = (externalId) =>
    [...state.waitlist.values()].find((e) => e.externalId === externalId)
  const findByEmail = (email) =>
    [...state.waitlist.values()].find((e) => e.email === email)
  // One join (or import row). Returns {entry, created} or {error:[code,message,extra]}.
  const upsertEntry = (b, { importing = false } = {}) => {
    const email = normaliseEmail(b.email)
    if (!email || !email.includes("@") || email.length > 320)
      return {
        error: [
          "invalid_request",
          "A valid email is needed.",
          { path: "email" },
        ],
      }
    const badDetails = checkDetails(b.details)
    if (badDetails)
      return {
        error: [
          "invalid_request",
          "details is too large.",
          { path: badDetails },
        ],
      }
    const via = b.admitted?.via ? String(b.admitted.via) : null
    let e = findByEmail(email)
    const bound = b.externalId ? findByExternal(b.externalId) : null
    if (bound && (!e || bound.id !== e.id))
      return {
        error: ["conflict", "That externalId belongs to another entry.", {}],
      }
    let created = false
    if (!e) {
      created = true
      e = {
        id: id("wl"),
        email,
        emailVerified: false,
        externalId: null,
        walletUserId: null,
        displayName: null,
        source: null,
        details: {},
        status: "waiting",
        via: null,
        joinedAt: (importing && b.joinedAt) || now(),
        decidedAt: null,
        bonus: [],
        inviteCodeId: null,
      }
      state.waitlist.set(e.id, e)
    }
    if (b.emailVerified === true) e.emailVerified = true
    if (b.externalId && !e.externalId) e.externalId = b.externalId
    if (b.walletUserId !== undefined && b.walletUserId !== null)
      e.walletUserId = b.walletUserId
    if (b.displayName !== undefined && b.displayName !== null)
      e.displayName = b.displayName
    if (b.source !== undefined && b.source !== null) e.source = b.source
    if (b.details) e.details = { ...e.details, ...b.details }
    const was = e.status
    if (importing) {
      if (via) {
        e.status = "accepted"
        e.via = via
        e.decidedAt = e.decidedAt ?? now()
      } else if (b.admitted === undefined || b.admitted === null) {
        // an import only ever creates waiting entries; an existing decision stands
      }
    } else if (
      (via && (was === "waiting" || was === "rejected")) ||
      (!via && was === "waiting" && state.waitlistSettings.mode === "open")
    ) {
      e.status = "accepted"
      e.via = via ?? "open"
      e.decidedAt = now()
      e.bonus = bonusRows(state.waitlistSettings.bonus)
    }
    touch(e)
    return { entry: e, created }
  }
  const waitingCount = () =>
    [...state.waitlist.values()].filter((v) => v.status === "waiting").length
  // `waitlist.joined`: what the real center sends for an app with `signupMail` (the stub sends it
  // at the join; the center sends it from its notify job, about a minute later).
  const emitJoined = (e, extra = {}) =>
    emit("waitlist.joined", {
      userId: e.walletUserId ?? e.externalId ?? null,
      entry: entryJson(e),
      waiting: waitingCount(),
      reviewUrl: `https://tokens.example/admin/waitlist?entry=${e.id}`,
      ...extra,
    })
  const acceptEntry = (e, bonus) => {
    if (e.status === "accepted") return false
    e.status = "accepted"
    e.via = "admin"
    e.decidedAt = now()
    e.bonus = bonusRows(bonus ?? state.waitlistSettings.bonus)
    touch(e)
    const userId = e.walletUserId ?? e.externalId ?? null
    emit("waitlist.accepted", {
      userId,
      entry: entryJson(e),
      bonus: entryJson(e).bonus,
    })
    settleBonuses(e)
    return true
  }
  const listEntries = (q) => {
    const limit = Math.min(200, Math.max(1, Number(q.get("limit")) || 50))
    const start = Number(q.get("cursor")) || 0
    const since = q.get("updatedSince")
    const all = [...state.waitlist.values()]
      .filter(
        (e) =>
          (!q.get("externalId") || e.externalId === q.get("externalId")) &&
          (!q.get("email") || e.email === normaliseEmail(q.get("email"))) &&
          (!q.get("status") || e.status === q.get("status")) &&
          (!since || e.updatedAt > since),
      )
      .sort((a, b) => a.seq - b.seq)
    const entries = all.slice(start, start + limit)
    return {
      entries: entries.map(entryJson),
      next: start + limit < all.length ? String(start + limit) : null,
    }
  }

  // ------------------------------------------------------------------ invite codes and referrals
  // Codes (admin codes and referral links), redemptions, one referral program and its allowances,
  // all in memory (CHANGES 54-62). The stub is one app, so a code's `apps` are not modelled.
  const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
  const canonicalCode = (code) =>
    String(code ?? "")
      .replace(/[\s-]/g, "")
      .toUpperCase()
  const shownCode = (canonical) =>
    canonical.length === 12 ? canonical.match(/.{4}/g).join("-") : canonical
  const newCode = () => {
    for (;;) {
      const bytes = randomBytes(12)
      const canonical = Array.from(
        bytes,
        (b) => ALPHABET[b % ALPHABET.length],
      ).join("")
      if (!codeByCanonical(canonical)) return canonical
    }
  }
  const codeByCanonical = (canonical) =>
    [...state.codes.values()].find((c) => c.canonical === canonical)
  const monthOf = (iso) => String(iso).slice(0, 7)
  const programJson = () =>
    state.program
      ? {
          campaignId: "cp_referral",
          name: "Referral program",
          allowance: state.program.allowance,
          admits: state.program.admits,
          qualifyOn: state.program.qualifyOn,
          creditCapPerMonth: state.program.creditCapPerMonth,
          bonus: { referrer: [], referred: [] },
        }
      : null
  const allowanceOf = (userId) =>
    state.allowances.has(userId)
      ? state.allowances.get(userId)
      : (state.program?.allowance ?? null)
  const allowanceView = (userId) => {
    const allowance = allowanceOf(userId)
    const used =
      state.referrals.filter(
        (r) => r.referrerId === userId && r.kind === "referral",
      ).length +
      [...state.codes.values()].filter(
        (c) =>
          c.ownerId === userId && c.personal && c.uses === 0 && !c.revokedAt,
      ).length
    return {
      campaignId: "cp_referral",
      allowance,
      used,
      left: allowance === null ? null : Math.max(0, allowance - used),
    }
  }
  const linkJson = (c) => ({
    codeId: c.id,
    code: shownCode(c.canonical),
    url: null,
    scope: c.scope,
    label: c.label,
    personal: c.personal,
    email: c.personal && c.uses === 0 ? c.email : null,
    active: !c.revokedAt && c.active,
    expiresAt: c.expiresAt,
    createdAt: c.createdAt,
  })
  const referralJson = (r) => ({
    id: r.id,
    campaignId: r.campaignId,
    codeId: r.codeId,
    referrerId: r.referrerId,
    referredId: r.referredId,
    scope: r.scope,
    via: r.via,
    status: r.status,
    credited: r.credited,
    firstForReferred: r.firstForReferred,
    joinedAt: r.joinedAt,
    qualifiedAt: r.qualifiedAt,
  })
  // Why a code does not work now for this address, or null. Takes no use.
  const refusalOf = (row, email) => {
    if (!row) return "unknown"
    if (row.revokedAt || (row.kind === "referral" && !row.active))
      return "withdrawn"
    if (row.expiresAt && row.expiresAt <= now()) return "expired"
    if (row.maxUses !== null && row.uses >= row.maxUses) return "used_up"
    if (row.email && email && normaliseEmail(email) !== row.email)
      return "other_address"
    if (
      row.kind === "referral" &&
      row.ownerId &&
      allowanceView(row.ownerId).left === 0
    )
      return "no_allowance"
    return null
  }
  // Decide a referral's credit and the referred person's first, then tell the app.
  const qualifyReferral = (r) => {
    if (r.status === "qualified") return r
    const at = now()
    const cap = state.program?.creditCapPerMonth ?? null
    const inMonth = state.referrals.filter(
      (x) =>
        x.referrerId === r.referrerId &&
        x.credited === true &&
        x.qualifiedAt &&
        monthOf(x.qualifiedAt) === monthOf(at),
    ).length
    r.status = "qualified"
    r.qualifiedAt = at
    r.credited = r.referrerId ? cap === null || inMonth < cap : false
    r.firstForReferred =
      r.referredId !== null &&
      !state.referrals.some(
        (x) =>
          x !== r && x.referredId === r.referredId && x.status === "qualified",
      )
    emit("referral.qualified", {
      referral: referralJson(r),
      credited: r.credited,
      firstForReferred: r.firstForReferred,
    })
    return r
  }
  const admitEntry = (e, via) => {
    if (e.status === "accepted") return false
    e.status = "accepted"
    e.via = via
    e.decidedAt = now()
    e.bonus = bonusRows(state.waitlistSettings.bonus)
    touch(e)
    return true
  }
  // A code on a join. Never throws; returns an InviteOutcome and may accept the entry.
  const redeemAtJoin = (entry, rawCode) => {
    const row = codeByCanonical(canonicalCode(rawCode))
    const reason = refusalOf(row, entry.email)
    const already = row
      ? state.redemptions.find(
          (x) => x.codeId === row.id && x.entryId === entry.id,
        )
      : null
    if (already || (row && !reason && entry.status === "accepted"))
      return {
        status: "not_needed",
        codeId: row.id,
        campaignId: row.campaignId,
      }
    if (
      row?.kind === "referral" &&
      row.ownerId &&
      entry.externalId === row.ownerId
    )
      return { status: "refused", reason: "own_code" }
    if (reason) return { status: "refused", reason }
    row.uses += 1
    if (row.personal) row.email = null
    const at = now()
    const redemption = {
      id: id("rd"),
      codeId: row.id,
      campaignId: row.campaignId,
      kind: row.kind,
      entryId: entry.id,
      referrerId: row.ownerId,
      referredId: entry.externalId,
      scope: row.scope,
      via: row.kind === "referral" ? "referral" : "invite",
      status: "joined",
      credited: null,
      firstForReferred: false,
      joinedAt: at,
      qualifiedAt: null,
    }
    state.redemptions.push(redemption)
    if (row.kind === "referral") {
      state.referrals.push(redemption)
      if (state.program?.admits) admitEntry(entry, "referral")
      if (state.program?.qualifyOn === "join") qualifyReferral(redemption)
    } else admitEntry(entry, "invite")
    entry.inviteCodeId = row.id
    touch(entry)
    return {
      status: "used",
      codeId: row.id,
      campaignId: row.campaignId,
      kind: row.kind,
      redemptionId: redemption.id,
    }
  }
  const renameUser = (from, body) => {
    const to = body.to
    const fromId =
      state.aliases.get(from) ?? (state.users.has(from) ? from : null)
    const toId = state.aliases.get(to) ?? (state.users.has(to) ? to : null)
    const sameEmail = (u) =>
      body.email
        ? [...state.users.values()]
            .filter(
              (x) =>
                x !== u &&
                x.email &&
                x.email.toLowerCase() === normaliseEmail(body.email),
            )
            .map((x) => x.userId)
        : []
    if (fromId && toId && fromId !== toId) return { conflict: true }
    if (fromId && toId)
      return {
        status: "already",
        user: state.users.get(toId),
        sameEmail: sameEmail(state.users.get(toId)),
      }
    if (!fromId && toId)
      return {
        status: "already",
        user: state.users.get(toId),
        sameEmail: sameEmail(state.users.get(toId)),
      }
    if (!fromId) return { status: "absent", user: null, sameEmail: [] }
    const u = state.users.get(fromId)
    state.users.delete(fromId)
    u.userId = to
    state.users.set(to, u)
    for (const [k, v] of state.aliases)
      if (v === fromId) state.aliases.set(k, to)
    state.aliases.set(from, to)
    for (const c of state.calls) if (c.userId === fromId) c.userId = to
    for (const x of state.purchases.values())
      if (x.userId === fromId) x.userId = to
    for (const x of state.refunds.values())
      if (x.userId === fromId) x.userId = to
    return { status: "renamed", user: u, sameEmail: sameEmail(u) }
  }
  const appUserJson = (u) => ({
    userId: u.userId,
    email: u.email,
    displayName: u.displayName,
    createdAt: u.createdAt,
    lastSeenAt: u.lastSeenAt,
  })

  // ------------------------------------------------------------------ gateway
  async function gateway(req, res, url, raw) {
    const shape = url.pathname === "/v1/messages" ? "anthropic" : "openai"
    const userId = req.headers["x-token-user"]
    if (!userId)
      return fail(res, "invalid_request", "x-token-user is required.", shape, {
        path: "x-token-user",
      })
    const u = user(
      decodeURIComponent(userId),
      req.headers["x-token-email"] &&
        decodeURIComponent(req.headers["x-token-email"]),
    )
    let body
    try {
      body = JSON.parse(raw || "{}")
    } catch {
      return fail(res, "invalid_request", "Body is not JSON.", shape)
    }
    const speech = url.pathname === "/v1/audio/speech"
    const backend = req.headers["x-token-backend"] === "own" ? "own" : "tokens"
    let model = speech
      ? VOICES.find((v) => v.id === (body.voice ?? "stub-voice")) &&
        "tts-stub-voice"
      : body.model
    const known = MODELS.find((m) => m.id === model)
    if (speech && !model) return fail(res, "not_found", "No such voice.", shape)
    if (!speech && backend === "tokens") {
      if (/unpriced/.test(model ?? ""))
        return fail(res, "model_not_priced", `${model} has no price.`, shape)
      if (!known)
        return fail(res, "unknown_model", `${model} is not offered.`, shape)
      if (known.protocol !== shape)
        return fail(
          res,
          "wrong_protocol",
          `${model} is served on the other endpoint.`,
          shape,
        )
    }
    if (backend === "own") {
      if (shape !== "openai" || speech)
        return fail(
          res,
          "wrong_protocol",
          "Own endpoints speak chat completions.",
          shape,
        )
      if (!u.own)
        return fail(
          res,
          "byo_not_configured",
          "No own endpoint saved.",
          shape,
          { action: "configure_own" },
        )
      if (!u.own.models.includes(model)) model = u.own.defaultModel
    }
    const provider = speech
      ? "openai"
      : backend === "own"
        ? "own"
        : known.provider
    if (backend === "tokens" && available(u, provider) <= 0)
      return fail(res, "insufficient_balance", "Out of tokens.", shape, {
        action: "buy_tokens",
        provider,
      })
    const endpoint = speech
      ? "speech"
      : shape === "anthropic"
        ? "messages"
        : "chat_completions"
    const call = {
      id: id("call"),
      t0: Date.now(),
      userId: u.userId,
      status: "admitted",
      endpoint,
      provider,
      source: backend,
      requestedModel: body.model ?? model,
      model,
      stream: !!body.stream,
      attribution: attribution(req),
      error: null,
      createdAt: now(),
      finishedAt: null,
      latencyMs: null,
      usage: zeroUsage(),
      costMicros: 0,
      feeMicros: 0,
      chargedMicros: 0,
      fromGrantsMicros: 0,
      fromPurchasedMicros: 0,
      shortfallMicros: 0,
      balanceAfterMicros: 0,
    }
    state.calls.push(call)
    if (state.mode.providerError) {
      Object.assign(call, {
        status: "failed",
        finishedAt: now(),
        error: {
          code: "provider_error",
          message: "Stub provider error.",
          status: 529,
        },
      })
      return fail(res, "provider_error", "The provider failed.", shape, {
        status: 529,
        callId: call.id,
      })
    }
    const failKind = FAILS[req.headers["x-stub-fail"]]
      ? req.headers["x-stub-fail"]
      : state.mode.fail
    const failing =
      backend === "tokens" &&
      failKind &&
      (!speech || (body.voice ?? "stub-voice") !== "stub-voice-eleven")
    if (failing && !speech) {
      const code = FAILS[failKind]
      const name = PROVIDER_NAME[provider]
      const message =
        failKind === "out_of_credit"
          ? `The ${name} account behind the token center is out of credit; nothing was charged.`
          : failKind === "overloaded"
            ? `${name} is overloaded; nothing was charged. Try again shortly.`
            : `${name} is rate limiting the token center; nothing was charged. Try again shortly.`
      Object.assign(call, {
        status: "failed",
        finishedAt: now(),
        error: { code, message, provider, model },
      })
      return fail(res, code, message, shape, {
        provider,
        model,
        callId: call.id,
        ...(failKind === "out_of_credit" ? {} : { retryAfterSeconds: 7 }),
      })
    }
    // Speech does not fail: it falls back to the app's other voice, on a provider that is not failing.
    let fallbackVoice = null
    if (failing && speech) {
      fallbackVoice = "stub-voice-eleven"
      call.model = fallbackVoice
      call.provider = "elevenlabs"
    }
    if (speech) {
      const chars = [...String(body.input ?? "")].length
      if (!chars || chars > 4096) {
        call.status = "failed"
        return fail(
          res,
          "invalid_request",
          "input must be 1..4096 characters.",
          shape,
          { path: "input" },
        )
      }
      call.usage = { ...zeroUsage(), units: { tts_chars: chars } }
      charge(u, call, call.provider, costOf(call.usage))
      const audio = silentMp3()
      res.writeHead(200, {
        "content-type": "audio/mpeg",
        "x-token-chars": String(chars),
        ...(fallbackVoice ? { "x-token-voice-fallback": fallbackVoice } : {}),
        ...chargeHeaders(call),
      })
      return res.end(audio)
    }
    if (shape === "openai" && body.stream) {
      body.stream_options = { ...body.stream_options, include_usage: true }
      raw = JSON.stringify(body)
    }
    const upstream =
      backend === "own" ? (u.own.upstream ?? UP.openai) : UP[shape]
    const head = {
      "x-token-call-id": call.id,
      "x-token-source": call.source,
      "x-token-model": call.model,
    }
    const trailer = () => {
      if (req.headers["x-token-trailer"] === "event")
        sse(res, [["token_center", publicCall(call)]])
    }
    if (upstream) {
      const out = await forward(
        req,
        res,
        upstream,
        url.pathname.replace(/^\/v1/, ""),
        raw,
        shape,
        !!body.stream,
        head,
      )
      call.usage = out.usage
      if (!out.ok) {
        charge(u, call, provider, backend === "own" ? 0 : costOf(out.usage))
        call.status = "failed"
        return fail(
          res,
          backend === "own" ? "byo_failed" : "provider_error",
          `Upstream answered ${out.status}.`,
          shape,
          { status: out.status, callId: call.id },
        )
      }
      charge(u, call, provider, backend === "own" ? 0 : costOf(out.usage))
      if (out.streamed) {
        trailer()
        return res.end()
      }
      res.writeHead(200, {
        "content-type": "application/json",
        ...chargeHeaders(call),
      })
      return res.end(out.text)
    }
    const message =
      shape === "anthropic"
        ? cannedAnthropic({ ...body, model })
        : cannedOpenAI({ ...body, model })
    call.usage =
      shape === "anthropic"
        ? fromAnthropic(zeroUsage(), message.usage)
        : fromOpenAI(message.usage)
    if (!body.stream) {
      charge(u, call, provider, backend === "own" ? 0 : costOf(call.usage))
      return json(res, 200, message, chargeHeaders(call))
    }
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      ...head,
    })
    sse(
      res,
      shape === "anthropic"
        ? cannedAnthropicStream(message)
        : cannedOpenAIStream(message),
    )
    charge(u, call, provider, backend === "own" ? 0 : costOf(call.usage))
    trailer()
    res.end()
  }

  // ------------------------------------------------------------------ app API
  const page = (calls, q) => {
    const f = calls
      .filter(
        (c) =>
          (!q.get("userId") || c.userId === q.get("userId")) &&
          ["scope", "job", "correlation", "purpose"].every(
            (k) => !q.get(k) || c.attribution[k] === q.get(k),
          ) &&
          (!q.get("source") || c.source === q.get("source")) &&
          (!q.get("since") || c.createdAt >= q.get("since")),
      )
      .reverse()
    const start = Number(q.get("cursor") ?? 0),
      limit = Math.min(Number(q.get("limit") ?? 50), 200)
    const sum = (k) => f.reduce((s, c) => s + (c[k] ?? c.usage[k] ?? 0), 0)
    return {
      calls: f.slice(start, start + limit).map(publicCall),
      nextCursor: start + limit < f.length ? String(start + limit) : null,
      totals: {
        count: f.length,
        ...Object.fromEntries(
          [
            "costMicros",
            "feeMicros",
            "chargedMicros",
            "inputTokens",
            "outputTokens",
            "cacheReadTokens",
            "cacheWriteTokens",
            "cacheWrite5mTokens",
            "cacheWrite1hTokens",
            "totalTokens",
          ].map((k) => [k, sum(k)]),
        ),
      },
    }
  }
  const ownView = (u) =>
    u.own && {
      ...u.own,
      apiKey: undefined,
      upstream: undefined,
      order: u.order,
    }
  async function api(req, res, url, raw) {
    const p = url.pathname,
      m = req.method,
      q = url.searchParams
    let body = {}
    try {
      body = raw ? JSON.parse(raw) : {}
    } catch {
      return fail(res, "invalid_request", "Body is not JSON.")
    }
    if (p === "/api/v1/app")
      return json(res, 200, {
        id: "app_stub",
        name: "Stub app",
        unit: UNIT,
        purchaseOptions: OPTIONS,
        feeBps: FEE_BPS,
        lowBalanceMicros: 500_000,
        maxInFlightPerUser: 4,
        livemode: false,
        returnOrigins: ["http://localhost", "http://127.0.0.1"],
      })
    if (p === "/api/v1/models") return json(res, 200, { models: MODELS })
    if (p === "/api/v1/voices") return json(res, 200, { voices: VOICES })
    // A voice's sample: a short mp3 of it saying a fixed line, charged to nobody.
    const sampled = p.match(/^\/api\/v1\/voices\/([^/]+)\/sample$/)
    if (sampled) {
      if (!VOICES.some((v) => v.id === decodeURIComponent(sampled[1])))
        return fail(res, "not_found", "This app has no such voice.")
      res.writeHead(200, {
        "content-type": "audio/mpeg",
        "cache-control": "private, max-age=86400",
      })
      return res.end(
        Buffer.concat([
          Buffer.from("ID3\x03\x00\x00\x00\x00\x00\x00", "latin1"),
          Buffer.alloc(256),
        ]),
      )
    }
    if (p === "/api/v1/sale-prices")
      return json(res, 200, {
        prices: SALE,
        feeBps: FEE_BPS,
        paymentsAvailable: true,
        options: OPTIONS,
      })
    if (p === "/api/v1/calls") return json(res, 200, page(state.calls, q))
    let r = p.match(/^\/api\/v1\/calls\/([^/]+)$/)
    if (r) {
      const c = state.calls.find((x) => x.id === r[1])
      return c
        ? json(res, 200, publicCall(c))
        : fail(res, "not_found", "No such call.")
    }
    if (p === "/api/v1/route") {
      if (!body.userId || !body.model)
        return fail(
          res,
          "invalid_request",
          "userId and model are needed.",
          "api",
          { path: body.userId ? "model" : "userId" },
        )
      const u = user(body.userId),
        needs = body.needs ?? [],
        own =
          u.own &&
          u.order !== "tokens_only" &&
          needs.every((n) => n !== "voice" && u.own.capabilities.includes(n))
      const ownFirst =
        own &&
        (u.order === "own_only" ||
          u.order === "own_then_tokens" ||
          (u.order === "tokens_then_own" &&
            available(
              u,
              MODELS.find((x) => x.id === body.model)?.provider ?? "anthropic",
            ) <= 0))
      const known = MODELS.find((x) => x.id === body.model)
      if (ownFirst)
        return json(res, 200, {
          source: "own",
          protocol: "openai",
          model: u.own.models.includes(body.model)
            ? body.model
            : u.own.defaultModel,
          backend: "own",
          fallback: null,
          availableMicros: summary(u).availableMicros,
        })
      if (!known)
        return fail(
          res,
          /unpriced/.test(body.model ?? "")
            ? "model_not_priced"
            : "unknown_model",
          `${body.model} is not offered.`,
        )
      const missing =
        u.own &&
        u.order !== "tokens_only" &&
        needs.find((n) => n === "voice" || !u.own.capabilities.includes(n))
      if (available(u, known.provider) <= 0)
        return fail(
          res,
          missing ? "capability_unavailable" : "insufficient_balance",
          missing ? `Your own service can't do ${missing}.` : "Out of tokens.",
          "api",
          { action: "buy_tokens", ...(missing ? { capability: missing } : {}) },
        )
      return json(res, 200, {
        source: "tokens",
        protocol: known.protocol,
        model: known.id,
        backend: "tokens",
        fallback:
          missing && u.order !== "tokens_then_own"
            ? { reason: "capability", capability: missing }
            : null,
        availableMicros: available(u, known.provider),
      })
    }
    // ---- invite codes and referrals
    if (p === "/api/v1/invites/check" && m === "GET") {
      const code = q.get("code")
      if (!code)
        return fail(res, "invalid_request", "code is needed.", "api", {
          path: "code",
        })
      const row = codeByCanonical(canonicalCode(code))
      const reason = refusalOf(row, q.get("email"))
      if (reason) return json(res, 200, { ok: false, reason })
      return json(res, 200, {
        ok: true,
        kind: row.kind,
        personal: row.personal,
        expiresAt: row.expiresAt,
        ownerId: row.ownerId,
        scope: row.scope,
        label: row.label,
      })
    }
    if (p === "/api/v1/invites/import" && m === "POST") {
      const codes = body.codes ?? [],
        refs = body.referrals ?? [],
        allows = body.allowances ?? []
      if (codes.length > 500)
        return fail(
          res,
          "invalid_request",
          "codes must be at most 500.",
          "api",
          { path: "codes" },
        )
      const out = {
        campaigns: 0,
        created: 0,
        joined: 0,
        updated: 0,
        redemptions: 0,
        referrals: 0,
        allowances: 0,
        refused: [],
      }
      const campaigns = new Set()
      for (const c of codes) {
        const canonical = canonicalCode(c.code)
        if (!/^[A-Z0-9]{4,64}$/.test(canonical)) {
          out.refused.push({ code: c.code, reason: "invalid code" })
          continue
        }
        const campaign = c.owner ? "cp_referral" : (c.campaign ?? "Imported")
        let row = codeByCanonical(canonical)
        if (row && row.campaignId !== campaign) {
          out.refused.push({ code: c.code, reason: "canonical collision" })
          continue
        }
        if (!row) {
          if (!campaigns.has(campaign)) {
            campaigns.add(campaign)
            out.campaigns++
          }
          row = {
            id: id("ic"),
            canonical,
            campaignId: campaign,
            kind: c.owner ? "referral" : "code",
            maxUses: c.maxUses ?? null,
            uses: c.uses ?? 0,
            email: c.email ? normaliseEmail(c.email) : null,
            personal: Boolean(c.email),
            expiresAt: c.expiresAt ?? null,
            revokedAt: c.revokedAt ?? null,
            ownerId: c.owner?.userId ?? null,
            scope: c.owner?.scope ?? null,
            label: c.owner?.label ?? null,
            active: c.owner?.active ?? true,
            note: c.note ?? null,
            createdAt: c.createdAt ?? now(),
          }
          if (row.kind === "referral" && !state.program)
            state.program = {
              allowance: null,
              admits: true,
              qualifyOn: "join",
              creditCapPerMonth: null,
            }
          state.codes.set(row.id, row)
          out.created++
        } else {
          Object.assign(row, {
            maxUses: c.maxUses ?? null,
            uses: Math.max(row.uses, c.uses ?? 0),
            expiresAt: c.expiresAt ?? null,
            revokedAt: c.revokedAt ?? null,
          })
          out.updated++
        }
        for (const x of c.redemptions ?? []) {
          state.redemptions.push({
            id: id("rd"),
            codeId: row.id,
            campaignId: row.campaignId,
            kind: "code",
            entryId: null,
            referrerId: null,
            referredId: x.externalId ?? null,
            scope: null,
            via: "invite",
            status: "joined",
            credited: null,
            firstForReferred: false,
            joinedAt: x.redeemedAt,
            qualifiedAt: null,
          })
          out.redemptions++
        }
      }
      for (const r of refs) {
        const row = r.code ? codeByCanonical(canonicalCode(r.code)) : null
        const known = state.referrals.some(
          (x) =>
            x.referredId === r.referredId &&
            x.scope === (r.scope ?? null) &&
            x.referrerId === r.referrerId,
        )
        if (known) continue
        state.referrals.push({
          id: id("rd"),
          codeId: row?.id ?? null,
          campaignId: "cp_referral",
          kind: "referral",
          entryId: null,
          referrerId: r.referrerId,
          referredId: r.referredId,
          scope: r.scope ?? null,
          via: r.via,
          status: r.qualifiedAt ? "qualified" : "joined",
          credited: r.credited ?? null,
          firstForReferred: false,
          joinedAt: r.joinedAt,
          qualifiedAt: r.qualifiedAt ?? null,
        })
        out.referrals++
      }
      for (const a of allows) {
        state.allowances.set(a.userId, a.allowance)
        out.allowances++
      }
      return json(res, 200, out)
    }
    if (p === "/api/v1/referrals/program" && m === "GET")
      return json(res, 200, programJson())
    if (p.startsWith("/api/v1/referrals") && m === "POST" && !state.program)
      return fail(res, "not_found", "This app has no referral program.")
    if (p === "/api/v1/referrals/links" && m === "GET") {
      const userId = q.get("userId")
      if (!userId)
        return fail(res, "invalid_request", "userId is needed.", "api", {
          path: "userId",
        })
      const scope = q.get("scope")
      return json(res, 200, {
        links: [...state.codes.values()]
          .filter(
            (c) =>
              c.ownerId === userId &&
              (!scope || c.scope === scope) &&
              !(c.personal && c.uses > 0),
          )
          .map(linkJson),
        allowance: state.program ? allowanceView(userId) : null,
      })
    }
    if (p === "/api/v1/referrals/links" && m === "POST") {
      if (!body.userId)
        return fail(res, "invalid_request", "userId is needed.", "api", {
          path: "userId",
        })
      const scope = body.scope ?? null
      if (body.email) {
        const email = normaliseEmail(body.email)
        if (!email.includes("@"))
          return fail(
            res,
            "invalid_request",
            "A valid email is needed.",
            "api",
            {
              path: "email",
            },
          )
        const view = allowanceView(body.userId)
        if (view.left === 0)
          return fail(res, "conflict", "No invites left.", "api", {
            reason: "no_allowance",
          })
        const row = {
          id: id("ic"),
          canonical: newCode(),
          campaignId: "cp_referral",
          kind: "referral",
          maxUses: 1,
          uses: 0,
          email,
          personal: true,
          expiresAt: null,
          revokedAt: null,
          ownerId: body.userId,
          scope,
          label: body.label ?? null,
          active: true,
          note: null,
          createdAt: now(),
        }
        state.codes.set(row.id, row)
        return json(res, 201, {
          link: linkJson(row),
          allowance: allowanceView(body.userId),
        })
      }
      let row = [...state.codes.values()].find(
        (c) =>
          c.ownerId === body.userId &&
          !c.personal &&
          c.scope === scope &&
          !c.revokedAt,
      )
      const made = !row
      if (!row) {
        row = {
          id: id("ic"),
          canonical: newCode(),
          campaignId: "cp_referral",
          kind: "referral",
          maxUses: null,
          uses: 0,
          email: null,
          personal: false,
          expiresAt: null,
          revokedAt: null,
          ownerId: body.userId,
          scope,
          label: body.label ?? null,
          active: true,
          note: null,
          createdAt: now(),
        }
        state.codes.set(row.id, row)
      } else if (body.label !== undefined && body.label !== null)
        row.label = body.label
      return json(res, made ? 201 : 200, {
        link: linkJson(row),
        allowance: allowanceView(body.userId),
      })
    }
    if (p === "/api/v1/referrals/links/active" && m === "POST") {
      if (!body.userId || typeof body.active !== "boolean")
        return fail(
          res,
          "invalid_request",
          "userId and active are needed.",
          "api",
          { path: body.userId ? "active" : "userId" },
        )
      let changed = 0
      for (const c of state.codes.values())
        if (
          c.ownerId === body.userId &&
          !c.personal &&
          (body.scope === undefined ||
            body.scope === null ||
            c.scope === body.scope) &&
          c.active !== body.active
        ) {
          c.active = body.active
          changed++
        }
      return json(res, 200, { changed })
    }
    if (p === "/api/v1/referrals/qualify" && m === "POST") {
      if (!body.referredId)
        return fail(res, "invalid_request", "referredId is needed.", "api", {
          path: "referredId",
        })
      const scopes = Array.isArray(body.scopes) ? body.scopes : null
      const out = state.referrals
        .filter(
          (r) =>
            r.referredId === body.referredId &&
            r.status === "joined" &&
            (!scopes || (r.scope !== null && scopes.includes(r.scope))),
        )
        .map((r) => referralJson(qualifyReferral(r)))
      return json(res, 200, { referrals: out })
    }
    if (p === "/api/v1/referrals/stats" && m === "GET") {
      const userId = q.get("userId"),
        scope = q.get("scope")
      const mine = state.referrals.filter(
        (r) => r.referrerId === userId && (!scope || r.scope === scope),
      )
      return json(res, 200, {
        joined: mine.length,
        qualified: mine.filter((r) => r.status === "qualified").length,
        credited: mine.filter((r) => r.credited === true).length,
      })
    }
    r = p.match(/^\/api\/v1\/referrals\/users\/([^/]+)$/)
    if (r && m === "DELETE") {
      const userId = decodeURIComponent(r[1])
      const links = [...state.codes.values()].filter(
        (c) => c.ownerId === userId,
      )
      for (const c of links) state.codes.delete(c.id)
      const received = state.referrals.filter((x) => x.referredId === userId)
      state.referrals = state.referrals.filter((x) => x.referredId !== userId)
      let made = 0
      for (const x of state.referrals)
        if (x.referrerId === userId) {
          x.referrerId = null
          made++
        }
      return json(res, 200, {
        links: links.length,
        received: received.length,
        made,
      })
    }
    if (p === "/api/v1/referrals" && m === "GET") {
      const limit = Math.min(200, Math.max(1, Number(q.get("limit")) || 50))
      const start = Number(q.get("cursor")) || 0
      const all = state.referrals.filter(
        (x) =>
          (!q.get("referrerId") || x.referrerId === q.get("referrerId")) &&
          (!q.get("referredId") || x.referredId === q.get("referredId")) &&
          (!q.get("scope") || x.scope === q.get("scope")) &&
          (!q.get("status") || x.status === q.get("status")),
      )
      return json(res, 200, {
        referrals: all.slice(start, start + limit).map(referralJson),
        next: start + limit < all.length ? String(start + limit) : null,
      })
    }
    if (p === "/api/v1/referrals" && m === "POST") {
      if (!body.referredId || (!body.code && !body.referrerId))
        return fail(
          res,
          "invalid_request",
          "referredId and a code or referrerId are needed.",
          "api",
          { path: body.referredId ? "code" : "referredId" },
        )
      const row = body.code ? codeByCanonical(canonicalCode(body.code)) : null
      const scope = body.scope ?? row?.scope ?? null
      const referrerId = row ? row.ownerId : body.referrerId
      const existing = state.referrals.find(
        (x) => x.referredId === body.referredId && x.scope === scope,
      )
      let outcome,
        referral = null,
        entry = null
      if (existing) {
        outcome = {
          status: "not_needed",
          codeId: existing.codeId,
          campaignId: existing.campaignId,
        }
        referral = existing
      } else {
        const reason = body.code
          ? row && row.kind !== "referral"
            ? "unknown"
            : refusalOf(row, body.email)
          : referrerId && allowanceView(referrerId).left === 0
            ? "no_allowance"
            : null
        if (referrerId && referrerId === body.referredId)
          outcome = { status: "refused", reason: "own_code" }
        else if (reason) outcome = { status: "refused", reason }
        else {
          if (row) {
            row.uses += 1
            if (row.personal) row.email = null
          }
          referral = {
            id: id("rd"),
            codeId: row?.id ?? null,
            campaignId: "cp_referral",
            kind: "referral",
            entryId: null,
            referrerId,
            referredId: body.referredId,
            scope,
            via: body.admit?.via ?? "referral",
            status: "joined",
            credited: null,
            firstForReferred: false,
            joinedAt: now(),
            qualifiedAt: null,
          }
          state.referrals.push(referral)
          state.redemptions.push(referral)
          outcome = {
            status: "used",
            codeId: referral.codeId,
            campaignId: "cp_referral",
            kind: "referral",
            redemptionId: referral.id,
          }
          if (state.program.qualifyOn === "join") qualifyReferral(referral)
        }
      }
      let admitted = false
      if (outcome.status === "used" && body.admit && body.email) {
        const done = upsertEntry({
          email: body.email,
          externalId: body.referredId,
          emailVerified: body.emailVerified,
          displayName: body.displayName,
          source: "referral",
        })
        if (!done.error) {
          entry = done.entry
          if (state.program.admits) admitted = admitEntry(entry, body.admit.via)
          if (entry.status === "accepted") entry.inviteCodeId = row?.id ?? null
          settleBonuses(entry)
        }
      }
      return json(res, 200, {
        outcome,
        referral: referral ? referralJson(referral) : null,
        admitted,
        entry: entry ? entryJson(entry) : null,
      })
    }
    if (p === "/api/v1/stats/events" && m === "POST") {
      const events = body.events
      if (!Array.isArray(events) || events.length > 500)
        return fail(
          res,
          "invalid_request",
          "events must be an array of at most 500.",
          "api",
          { path: "events" },
        )
      const reasons = {
        unknown_host: 0,
        invalid: 0,
        too_old: 0,
        duplicate: 0,
        disabled: 0,
      }
      let accepted = 0
      for (const e of events) {
        if (
          !e ||
          typeof e !== "object" ||
          typeof e.host !== "string" ||
          !e.host ||
          typeof e.path !== "string" ||
          !["pageview", "event"].includes(e.kind)
        ) {
          reasons.invalid += 1
        } else if (e.id && state.stats.events.some((x) => x.id === e.id)) {
          reasons.duplicate += 1
        } else {
          state.stats.events.push({ ...e, receivedAt: now() })
          accepted += 1
        }
      }
      return json(res, 202, {
        accepted,
        dropped: events.length - accepted,
        reasons,
      })
    }
    if (p === "/api/v1/stats/config" && (m === "PUT" || m === "GET")) {
      if (m === "PUT") {
        if (!Array.isArray(body.funnels))
          return fail(
            res,
            "invalid_request",
            "funnels must be an array.",
            "api",
            { path: "funnels" },
          )
        state.stats.config = {
          funnels: body.funnels,
          pages: body.pages ?? state.stats.config.pages,
        }
      }
      return json(res, 200, state.stats.config)
    }
    if (p === "/api/v1/waitlist" && m === "POST") {
      const out = upsertEntry(body)
      if (out.error)
        return fail(res, out.error[0], out.error[1], "api", out.error[2])
      const invite = body.invite
        ? redeemAtJoin(out.entry, body.invite)
        : undefined
      settleBonuses(out.entry)
      if (out.created && state.waitlistSettings.signupMail)
        emitJoined(out.entry)
      return json(res, out.created ? 201 : 200, {
        entry: entryJson(out.entry),
        created: out.created,
        ...(invite ? { invite } : {}),
      })
    }
    if (p === "/api/v1/waitlist" && m === "GET") {
      if (q.get("externalId") && q.get("email"))
        return fail(
          res,
          "invalid_request",
          "Ask by externalId or email, not both.",
          "api",
          {
            path: "email",
          },
        )
      return json(res, 200, listEntries(q))
    }
    if (p === "/api/v1/waitlist/import" && m === "POST") {
      const rows = body.entries
      if (!Array.isArray(rows) || rows.length > 500)
        return fail(
          res,
          "invalid_request",
          "entries must be an array of at most 500.",
          "api",
          {
            path: "entries",
          },
        )
      let created = 0,
        updated = 0
      const entries = []
      for (const row of rows) {
        const out = upsertEntry(row, { importing: true })
        if (out.error)
          return fail(res, out.error[0], out.error[1], "api", out.error[2])
        if (out.created) created++
        else updated++
        entries.push(entryJson(out.entry))
      }
      return json(res, 200, { created, updated, entries })
    }
    if (p === "/api/v1/waitlist" && m === "DELETE") {
      const x = q.get("externalId")
      const mail = q.get("email")
      if (Boolean(x) === Boolean(mail))
        return fail(
          res,
          "invalid_request",
          "Name the entry by externalId or by email, one of them.",
        )
      const e = [...state.waitlist.values()].find((v) =>
        x ? v.externalId === x : v.email === normaliseEmail(mail),
      )
      if (!e) return fail(res, "not_found", "No such waiting-list entry.")
      state.waitlist.delete(e.id)
      return json(res, 204)
    }
    r = p.match(/^\/api\/v1\/waitlist\/([^/]+)$/)
    if (r && m === "DELETE") {
      if (!state.waitlist.delete(decodeURIComponent(r[1])))
        return fail(res, "not_found", "No such waiting-list entry.")
      return json(res, 204)
    }
    if (r && m === "GET") {
      const e = state.waitlist.get(decodeURIComponent(r[1]))
      return e
        ? json(res, 200, entryJson(e))
        : fail(res, "not_found", "No such waiting-list entry.")
    }
    r = p.match(/^\/api\/v1\/users\/([^/]+)\/rename$/)
    if (r && m === "POST") {
      if (!body.to || typeof body.to !== "string")
        return fail(res, "invalid_request", "to is needed.", "api", {
          path: "to",
        })
      const out = renameUser(decodeURIComponent(r[1]), body)
      if (out.conflict)
        return fail(res, "conflict", "Both ids are different users.")
      return json(res, 200, {
        status: out.status,
        user: out.user ? appUserJson(out.user) : null,
        sameEmail: out.sameEmail,
      })
    }
    r = p.match(/^\/api\/v1\/users\/([^/]+)(\/.*)?$/)
    if (!r) return fail(res, "not_found", "No such endpoint.")
    const userId = decodeURIComponent(r[1]),
      rest = r[2] ?? "",
      seen = state.users.has(userId),
      u = user(userId)
    if (rest === "" && m === "PUT") {
      if (body.email !== undefined) u.email = body.email
      if (body.displayName !== undefined) u.displayName = body.displayName
      const { userId: i, email, displayName, createdAt, lastSeenAt } = u
      return json(res, 200, {
        userId: i,
        email,
        displayName,
        createdAt,
        lastSeenAt,
      })
    }
    if (rest === "/balance") return json(res, 200, balance(u, seen))
    if (rest === "/calls") {
      q.set("userId", userId)
      return json(res, 200, page(state.calls, q))
    }
    if (rest === "/history")
      return json(res, 200, {
        entries: [...u.history].reverse(),
        nextCursor: null,
      })
    if (rest === "/checkout" && m === "POST") {
      const price = SALE.find((s) => s.currency === body.currency)
      if (!price)
        return fail(res, "invalid_request", "Unknown currency.", "api", {
          path: "currency",
        })
      if (!(body.amountCents >= OPTIONS.minimumCents))
        return fail(
          res,
          "purchase_too_small",
          "The smallest amount is 5.",
          "api",
          { minimumCents: OPTIONS.minimumCents },
        )
      if (
        body.amountCents > OPTIONS.maximumCents ||
        (OPTIONS.packsOnly && !OPTIONS.packsCents.includes(body.amountCents))
      )
        return fail(
          res,
          "invalid_request",
          "That amount is not offered.",
          "api",
          { path: "amountCents" },
        )
      const purchase = {
        id: id("pur"),
        kind: "checkout",
        status: "open",
        currency: body.currency,
        amountCents: body.amountCents,
        taxCents: null,
        totalCents: null,
        creditMicros: Math.floor(
          (body.amountCents * 1_000_000) / price.centsPerDollar,
        ),
        failure: null,
        createdAt: now(),
        paidAt: null,
      }
      state.purchases.set(purchase.id, {
        purchase,
        userId,
        successUrl: body.successUrl,
        saveCard: !!body.saveCard,
      })
      return json(res, 201, {
        purchaseId: purchase.id,
        url: `http://localhost:${PORT}/stub/checkout/${purchase.id}`,
        expiresAt: new Date(Date.now() + 86400e3).toISOString(),
        creditMicros: purchase.creditMicros,
      })
    }
    if (rest === "/purchases" && m === "GET") {
      const mine = [...state.purchases.values()]
        .filter((x) => x.userId === userId && x.purchase.status === "paid")
        .reverse()
        .map((x) => withRefundFigures(u, x.purchase))
      const start = Number(q.get("cursor") ?? 0),
        limit = Math.min(Number(q.get("limit") ?? 50), 200)
      return json(res, 200, {
        purchases: mine.slice(start, start + limit),
        nextCursor: start + limit < mine.length ? String(start + limit) : null,
      })
    }
    r = rest.match(/^\/purchases\/([^/]+)\/refund$/)
    if (r && m === "POST") {
      const x = state.purchases.get(r[1])
      if (!x || x.userId !== userId)
        return fail(res, "not_found", "No such purchase.")
      const key = req.headers["idempotency-key"]
      const kept = key && state.refunds.get(`${r[1]}:${key}`)
      if (kept) return json(res, kept.status === "pending" ? 202 : 201, kept)
      const left = refundable(u, x.purchase)
      if (x.purchase.status !== "paid" || left <= 0)
        return fail(
          res,
          "refund_not_available",
          "There is nothing left of this purchase to refund.",
          "api",
          { refundableCreditMicros: 0 },
        )
      const credit = body.creditMicros ?? left
      if (!Number.isSafeInteger(credit) || credit <= 0 || credit > left)
        return fail(
          res,
          "refund_amount_invalid",
          "That is not an amount this purchase can refund.",
          "api",
          { refundableCreditMicros: left },
        )
      if (state.mode.refundRefused)
        return fail(
          res,
          "refund_refused_by_processor",
          "The payment processor will not refund this payment any more.",
        )
      const pending = !!state.mode.refundPending
      const paid = x.purchase.totalCents ?? x.purchase.amountCents
      const refund = {
        id: id("ref"),
        purchaseId: x.purchase.id,
        status: pending ? "pending" : "succeeded",
        creditMicros: credit,
        amountCents:
          Number(
            (BigInt(paid) * BigInt((x.refundedCredit ?? 0) + credit)) /
              BigInt(x.purchase.creditMicros),
          ) - (x.refundedCents ?? 0),
        currency: x.purchase.currency,
        initiatedBy: "app",
        failure: null,
        createdAt: now(),
        settledAt: pending ? null : now(),
      }
      const pm = presentmentOf(x.purchase)
      if (pm) {
        refund.presentmentCurrency = pm.currency
        refund.presentmentAmountCents = Math.floor(
          (pm.total * refund.amountCents) / pm.paid,
        )
      }
      u.purchased -= credit
      x.refundedCredit = (x.refundedCredit ?? 0) + credit
      x.refundedCents = (x.refundedCents ?? 0) + refund.amountCents
      state.refunds.set(`${r[1]}:${key}`, refund)
      u.history.push({ type: "refund", at: refund.createdAt, refund })
      crossings(u)
      if (!pending)
        emit("purchase.refunded", {
          userId: u.userId,
          purchase: withRefundFigures(u, x.purchase),
          refund,
          balance: summary(u),
        })
      return json(res, pending ? 202 : 201, refund)
    }
    r = rest.match(/^\/purchases\/([^/]+)$/)
    if (r) {
      const x = state.purchases.get(r[1])
      return x && x.userId === userId
        ? json(
            res,
            200,
            x.purchase.status === "paid"
              ? withRefundFigures(u, x.purchase)
              : x.purchase,
          )
        : fail(res, "not_found", "No such purchase.")
    }
    if (rest === "/autorefill") {
      if (m === "PUT") {
        // Only the settings: a card or payment method is never accepted here.
        const fields = [
          "enabled",
          "thresholdMicros",
          "amountCents",
          "currency",
          "monthlyMaxCents",
        ]
        const unknown = Object.keys(body).filter((k) => !fields.includes(k))
        if (unknown.length)
          return fail(
            res,
            "invalid_request",
            `Auto-refill takes only its settings; ${unknown.join(", ")} is not one.`,
            "api",
            { path: unknown[0] },
          )
        if (body.enabled && !u.autoRefill.card)
          return fail(res, "no_card", "Save a card first.")
        for (const k of fields)
          if (body[k] !== undefined) u.autoRefill[k] = body[k]
      }
      return json(res, 200, u.autoRefill)
    }
    if (rest === "/card" && m === "POST")
      return json(res, 201, {
        url: `http://localhost:${PORT}/stub/card/${encodeURIComponent(userId)}?to=${encodeURIComponent(body.successUrl)}`,
        expiresAt: new Date(Date.now() + 86400e3).toISOString(),
      })
    if (rest === "/card" && m === "DELETE") {
      u.autoRefill.card = null
      u.autoRefill.enabled = false
      return json(res, 204)
    }
    if (rest === "/own-endpoint") {
      if (m === "GET") return json(res, 200, u.own ? ownView(u) : null)
      if (m === "DELETE") {
        u.own = null
        u.order = "tokens_only"
        return json(res, 204)
      }
      if (!/^https?:\/\//.test(body.baseUrl ?? "") || !body.models?.length)
        return fail(
          res,
          "invalid_request",
          "baseUrl and models are needed.",
          "api",
          { path: "baseUrl" },
        )
      const key = body.apiKey === undefined ? u.own?.apiKey : body.apiKey
      u.own = {
        baseUrl: body.baseUrl,
        apiKey: key,
        hasKey: !!key,
        keyHint: key ? key.slice(-4) : null,
        models: body.models,
        defaultModel: body.defaultModel ?? body.models[0],
        capabilities: body.capabilities ?? [],
        toolChoice: body.toolChoice === "required" ? "required" : "auto",
        monthlyTokenLimit: body.monthlyTokenLimit ?? null,
        usedThisMonth: 0,
        periodEndsAt: new Date(
          Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1),
        ).toISOString(),
        lastTest: null,
        upstream: env.TOKENS_STUB_OWN_UPSTREAM || null,
      }
      u.order = body.order ?? "own_then_tokens"
      return json(res, 200, ownView(u))
    }
    if (rest === "/own-endpoint/test") {
      if (!u.own)
        return fail(res, "byo_not_configured", "No own endpoint saved.")
      u.own.lastTest = {
        ok: !/fail/.test(u.own.baseUrl),
        at: now(),
        latencyMs: 42,
        models: u.own.models,
        error: /fail/.test(u.own.baseUrl)
          ? {
              code: "byo_failed",
              message: "The endpoint answered 401.",
              status: 401,
            }
          : null,
      }
      return json(res, 200, u.own.lastTest)
    }
    if (rest === "/backend-order" && m === "PUT") {
      if (!u.own && body.order !== "tokens_only")
        return fail(res, "byo_not_configured", "Save an own endpoint first.")
      u.order = body.order
      return json(res, 200, { order: u.order })
    }
    return fail(res, "not_found", "No such endpoint.")
  }

  // ------------------------------------------------------------------ stub controls (no auth)
  async function control(req, res, url, raw) {
    const body = raw ? JSON.parse(raw) : {}
    if (url.pathname === "/stub/reset") {
      reset()
      return json(res, 200, { ok: true })
    }
    if (url.pathname === "/stub/mode") {
      Object.assign(state.mode, body)
      return json(res, 200, state.mode)
    }
    if (url.pathname === "/stub/stats") return json(res, 200, state.stats)
    if (url.pathname === "/stub/state")
      return json(res, 200, {
        users: [...state.users.values()].map((u) => balance(u)),
        calls: state.calls.map(publicCall),
        mode: state.mode,
        waitlist: [...state.waitlist.values()].map(entryJson),
        waitlistSettings: state.waitlistSettings,
        codes: [...state.codes.values()].map((c) => ({
          ...c,
          code: shownCode(c.canonical),
        })),
        redemptions: state.redemptions.map(referralJson),
        referrals: state.referrals.map(referralJson),
        program: programJson(),
        allowances: Object.fromEntries(state.allowances),
        aliases: Object.fromEntries(state.aliases),
      })
    if (url.pathname === "/stub/balance") {
      const u = user(body.userId)
      u.purchased = body.purchasedMicros
      crossings(u)
      return json(res, 200, balance(u))
    }
    if (url.pathname === "/stub/grant") {
      const u = user(body.userId)
      if (body.provider === null)
        return fail(
          res,
          "invalid_request",
          "Every lot is locked to one provider.",
          "api",
          { path: "provider" },
        )
      const lot = {
        id: id("lot"),
        kind: body.kind ?? "airdrop",
        provider: body.provider ?? "anthropic",
        grantedMicros: body.micros,
        spentMicros: 0,
        remainingMicros: body.micros,
        expiresAt: body.expiresAt ?? null,
        reason: body.reason ?? null,
        createdAt: now(),
      }
      u.lots.push(lot)
      u.history.push({ type: "grant", at: lot.createdAt, lot })
      crossings(u)
      return json(
        res,
        200,
        emit("grant.received", {
          userId: u.userId,
          source: lot.kind,
          lot,
          airdropId: lot.kind === "airdrop" ? id("drop") : null,
          balance: summary(u),
        }),
      )
    }
    if (url.pathname === "/stub/expire") {
      for (const u of state.users.values())
        for (const lot of u.lots)
          if (lot.id === body.lotId && lot.remainingMicros > 0) {
            const expiredMicros = lot.remainingMicros
            lot.remainingMicros = 0
            lot.expiresAt = now()
            u.history.push({
              type: "expiry",
              at: now(),
              lotId: lot.id,
              expiredMicros,
            })
            crossings(u)
            return json(
              res,
              200,
              emit("grant.expired", {
                userId: u.userId,
                lot,
                expiredMicros,
                balance: summary(u),
              }),
            )
          }
      return fail(res, "not_found", "No such live lot.")
    }
    if (url.pathname === "/stub/waitlist/mode") {
      if (
        body.mode !== undefined &&
        body.mode !== "waiting" &&
        body.mode !== "open"
      )
        return fail(res, "invalid_request", "mode is waiting or open.", "api", {
          path: "mode",
        })
      if (body.signupMail !== undefined && typeof body.signupMail !== "boolean")
        return fail(res, "invalid_request", "signupMail is a boolean.", "api", {
          path: "signupMail",
        })
      if (body.mode !== undefined) state.waitlistSettings.mode = body.mode
      if (body.signupMail !== undefined)
        state.waitlistSettings.signupMail = body.signupMail
      return json(res, 200, state.waitlistSettings)
    }
    if (url.pathname === "/stub/waitlist/alert") {
      if (body.digest) {
        const count = Number(body.count) > 0 ? Number(body.count) : 21
        return json(
          res,
          200,
          emit("waitlist.digest", {
            userId: null,
            count,
            waitingNew: count,
            admittedNew: 0,
            waiting: waitingCount(),
            reviewUrl: "https://tokens.example/admin/waitlist",
          }),
        )
      }
      if (body.test) {
        // A made-up sample that is never stored, as the admin's test send is.
        const sample = {
          id: id("wl"),
          email: "sample@example.com",
          emailVerified: true,
          externalId: null,
          walletUserId: null,
          displayName: "Sample Person",
          source: "test",
          details: {},
          status: "waiting",
          via: null,
          joinedAt: now(),
          decidedAt: null,
          bonus: [],
          inviteCodeId: null,
        }
        return json(res, 200, emitJoined(sample, { userId: null, test: true }))
      }
      const e = body.entryId
        ? state.waitlist.get(body.entryId)
        : [...state.waitlist.values()].at(-1)
      if (!e) return fail(res, "not_found", "No such waiting-list entry.")
      return json(res, 200, emitJoined(e))
    }
    if (url.pathname === "/stub/waitlist/bonus") {
      state.waitlistSettings.bonus = bonusRows(body.bonus)
      return json(res, 200, state.waitlistSettings)
    }
    if (
      url.pathname === "/stub/waitlist/accept" ||
      url.pathname === "/stub/waitlist/reject"
    ) {
      const e = state.waitlist.get(body.entryId)
      if (!e) return fail(res, "not_found", "No such waiting-list entry.")
      if (url.pathname.endsWith("/accept")) acceptEntry(e, body.bonus)
      else if (e.status === "waiting") {
        e.status = "rejected"
        e.decidedAt = now()
        touch(e)
      }
      return json(res, 200, entryJson(e))
    }
    if (url.pathname === "/stub/invites") {
      const canonical = body.code ? canonicalCode(body.code) : newCode()
      if (codeByCanonical(canonical))
        return fail(res, "conflict", "That code exists.")
      const row = {
        id: id("ic"),
        canonical,
        campaignId: `cp_${body.campaign ?? "codes"}`,
        kind: "code",
        maxUses: body.email ? 1 : (body.maxUses ?? null),
        uses: 0,
        email: body.email ? normaliseEmail(body.email) : null,
        personal: Boolean(body.email),
        expiresAt: body.expiresAt ?? null,
        revokedAt: body.revokedAt ?? null,
        ownerId: null,
        scope: null,
        label: null,
        active: true,
        note: null,
        createdAt: now(),
      }
      state.codes.set(row.id, row)
      return json(res, 201, { codeId: row.id, code: shownCode(canonical) })
    }
    if (url.pathname === "/stub/referrals/program") {
      state.program = {
        allowance: body.allowance ?? null,
        admits: body.admits ?? true,
        qualifyOn: body.qualifyOn === "app" ? "app" : "join",
        creditCapPerMonth: body.creditCapPerMonth ?? null,
      }
      return json(res, 200, programJson())
    }
    if (url.pathname === "/stub/referrals/allowance") {
      if (!body.userId)
        return fail(res, "invalid_request", "userId is needed.", "api", {
          path: "userId",
        })
      state.allowances.set(body.userId, body.allowance ?? null)
      return json(res, 200, allowanceView(body.userId))
    }
    if (url.pathname === "/stub/invites/send") {
      const row = state.codes.get(body.codeId)
      if (!row?.email)
        return fail(res, "not_found", "No personal code with that id.")
      emit("invite.send", {
        codeId: row.id,
        code: shownCode(row.canonical),
        email: row.email,
        url: null,
        expiresAt: row.expiresAt,
        campaignId: row.campaignId,
        note: row.note,
      })
      return json(res, 200, { sent: true })
    }
    if (url.pathname === "/stub/autorefill-fail") {
      const u = user(body.userId)
      u.autoRefill.enabled = false
      u.autoRefill.failedAt = now()
      return json(
        res,
        200,
        emit("autorefill.failed", {
          userId: u.userId,
          purchaseId: null,
          reason: "Your card was declined.",
        }),
      )
    }
    let r = url.pathname.match(/^\/stub\/checkout\/([^/]+)$/)
    if (r) {
      const x = state.purchases.get(r[1])
      if (!x) return fail(res, "not_found", "No such purchase.")
      if (x.purchase.status === "open") {
        const u = user(x.userId)
        Object.assign(x.purchase, {
          status: "paid",
          paidAt: now(),
          taxCents: 0,
          totalCents: x.purchase.amountCents,
        })
        u.purchased += x.purchase.creditMicros
        if (x.saveCard) u.autoRefill.card = { label: "Visa ending 4242" }
        u.history.push({ type: "purchase", at: now(), purchase: x.purchase })
        crossings(u)
        emit("purchase.completed", {
          userId: u.userId,
          purchase: x.purchase,
          balance: summary(u),
        })
      }
      res.writeHead(303, {
        location: (x.successUrl ?? "/").replace("{PURCHASE_ID}", x.purchase.id),
      })
      return res.end()
    }
    r = url.pathname.match(/^\/stub\/card\/([^/]+)$/)
    if (r) {
      user(decodeURIComponent(r[1])).autoRefill.card = {
        label: "Visa ending 4242",
      }
      res.writeHead(303, { location: url.searchParams.get("to") ?? "/" })
      return res.end()
    }
    return fail(res, "not_found", "No such stub control.")
  }

  // ------------------------------------------------------------------ server
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${PORT}`)
    try {
      const raw = await readBody(req)
      if (url.pathname.startsWith("/stub/"))
        return await control(req, res, url, raw)
      const shape =
        url.pathname === "/v1/messages"
          ? "anthropic"
          : url.pathname.startsWith("/v1/")
            ? "openai"
            : "api"
      if (state.mode.down)
        return fail(
          res,
          "center_unavailable",
          "The token center is unavailable.",
          shape,
        )
      const key =
        req.headers["x-api-key"] ??
        (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "")
      if (!key || (KEY && key !== KEY))
        return fail(res, "unauthenticated", "Unknown app key.", shape)
      if (url.pathname === "/v1/models")
        return json(res, 200, {
          object: "list",
          data: MODELS.map((x) => ({
            id: x.id,
            object: "model",
            type: "model",
            display_name: x.displayName,
            created: 1767225600,
            created_at: PRICE.effectiveFrom,
            owned_by: x.provider,
          })),
          has_more: false,
          first_id: MODELS[0].id,
          last_id: MODELS.at(-1).id,
        })
      if (
        req.method === "POST" &&
        ["/v1/messages", "/v1/chat/completions", "/v1/audio/speech"].includes(
          url.pathname,
        )
      )
        return await gateway(req, res, url, raw)
      if (url.pathname.startsWith("/api/v1/"))
        return await api(req, res, url, raw)
      fail(res, "not_found", "No such endpoint.", shape)
    } catch (e) {
      console.error("[stub]", e)
      if (!res.headersSent) fail(res, "internal_error", "Stub error.")
      else res.end()
    }
  })
  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(PORT, () => {
      PORT = server.address().port
      resolve({
        url: `http://localhost:${PORT}`,
        port: PORT,
        reset,
        close: () =>
          new Promise((done) => {
            for (const t of timers) clearTimeout(t)
            timers.clear()
            server.closeAllConnections?.()
            server.close(() => done())
          }),
      })
    })
  })
}
