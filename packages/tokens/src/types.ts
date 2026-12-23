/**
 * Token Center contract types, contract version 1.
 *
 * The single source of truth shared by the center and `@kaperkunde/tokens` (each carries a copy). openapi.yaml says the same thing
 * over HTTP; if the two ever disagree, this file wins and openapi.yaml is fixed.
 *
 * Conventions:
 * - Money is integer **micro-dollars** (`Micros`, 1 USD = 1_000_000). JSON carries it as a
 *   number (safe up to 9e15, i.e. $9bn). Never floats for balances.
 * - Fiat amounts for Stripe are integer **cents** in the named currency.
 * - Times are ISO 8601 strings in UTC (`2026-12-01T00:00:00.000Z`).
 * - `userId` is always the **app's own user id** (opaque string, 1..128 chars). The center never
 *   sees one app's users from another app (`appId` comes from the key, never from the body).
 */

export const CONTRACT_VERSION = 1 as const

/** Integer micro-dollars. */
export type Micros = number
/** Integer cents of a currency. */
export type Cents = number
export type IsoTime = string

// ---------------------------------------------------------------------------------------------
// Headers
// ---------------------------------------------------------------------------------------------

/**
 * Header names (lower case; HTTP is case-insensitive). Request values that carry user text --
 * `x-token-user`, `x-token-email` and every attribution header -- are
 * `encodeURIComponent`-encoded by the client (the package always encodes them) and decoded by
 * the center (a value that is not valid percent-encoding is taken as it is). A decoded
 * attribution value is at most 200 characters, longer is cut; a decoded user id is 1..128.
 */
export const TOKEN_HEADERS = {
  // --- request: who to charge (gateway: `user` required) ---
  /** The app's user id, URI-encoded. Required on every gateway request. */
  user: "x-token-user",
  /** The user's **verified** email, URI-encoded. Optional; stored/updated on the center's user row. */
  email: "x-token-email",
  // --- request: attribution, stored on the call, never interpreted ---
  /** What the call is for, a small closed set per app (e.g. storyteller, player, voice). */
  purpose: "x-token-purpose",
  /** A human line ("Telling Ash"). */
  activity: "x-token-activity",
  /** The app's grouping (e.g. a party or a world id). */
  scope: "x-token-scope",
  /** The app's job id (a job id in the app's own queue). */
  job: "x-token-job",
  /** What the call is about (e.g. a character or chapter id). */
  subject: "x-token-subject",
  /** Groups several gateway requests into one app-level call (the app's own ledger row id). */
  correlation: "x-token-correlation",
  // --- request: routing ---
  /** `tokens` (default) or `own`. `own` sends a chat-completions request to the user's own endpoint. */
  backend: "x-token-backend",
  /** `event`: append a final `event: token_center` SSE event carrying the CallCharge. Off by default. */
  trailer: "x-token-trailer",
  /** Idempotency for app API POSTs that create something (checkout, card setup, refund). */
  idempotencyKey: "idempotency-key",

  // --- response (gateway) ---
  callId: "x-token-call-id",
  /** `tokens` | `own` */
  source: "x-token-source",
  /** The model that actually ran (may differ from the requested one on `own`). */
  model: "x-token-model",
  /** Provider cost of the call at the price in force, micros. Absent on streams (use GET /api/v1/calls/:id or the trailer). */
  costMicros: "x-token-cost-micros",
  /** Fee charged on the purchased portion, micros. */
  feeMicros: "x-token-fee-micros",
  /** What the call came to, cost + fee, micros (the wallet lost this less any absorbed shortfall). */
  chargedMicros: "x-token-charged-micros",
  /** Total spendable after the charge (all lots, all providers), micros. */
  balanceMicros: "x-token-balance-micros",
  /** Characters metered on a speech call. */
  chars: "x-token-chars",
  /** On every error response: the stable ErrorCode. */
  error: "x-token-error",
  /** Rate limited / in-flight cap: seconds to wait (standard header). */
  retryAfter: "retry-after",
  /** On a speech answer: the voice id actually used, present only when it was not the one asked for. */
  voiceFallback: "x-token-voice-fallback",

  // --- webhooks (center -> app) ---
  /** `t=<unix seconds>,v1=<hex HMAC-SHA256(secret, `${t}.${rawBody}`)>` */
  signature: "token-signature",
  eventId: "token-event-id",
  /**
   * A webhook **response** header (CHANGES 68): `1` when the receiver ran a handler for the event's
   * type and it returned. For `waitlist.joined` and `waitlist.digest` the center counts a 2xx
   * without it as a failed attempt; other types ignore it.
   */
  handled: "token-handled",
} as const

/** The keys the gateway accepts for the app key: Anthropic SDKs send `x-api-key`, OpenAI SDKs `authorization: Bearer`. */
export const APP_KEY_HEADERS = ["x-api-key", "authorization"] as const

/** App key format: `tk_<live|test>_<keyId 12 chars>_<secret 40 chars base62>`. Only sha256(secret) is stored. */
export const APP_KEY_PATTERN =
  /^tk_(live|test)_[A-Za-z0-9]{12}_[A-Za-z0-9]{40}$/

/** Webhook signature tolerance. */
export const WEBHOOK_TOLERANCE_SECONDS = 300

// ---------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------

export const ERROR_CODES = [
  "unauthenticated", // 401 missing/unknown/revoked app key
  "forbidden", // 403 app disabled, or resource of another app
  "invalid_request", // 400 body/header shape wrong (details.path)
  "unknown_user", // 404 app API: user never seen and the op needs one (e.g. GET a call of nobody)
  "not_found", // 404 call, purchase, endpoint
  "unknown_model", // 404 model id not on the center (or not on the user's own endpoint)
  "model_not_priced", // 409 model known but no price in force: refused, never run free
  "wrong_protocol", // 400 e.g. a Claude model on /v1/chat/completions, an OpenAI model on /v1/messages
  "insufficient_balance", // 402 nothing spendable for this provider (available <= 0)
  "capability_unavailable", // 402 own endpoint lacks a capability AND tokens cannot cover it (details.capability)
  "byo_not_configured", // 409 backend=own but the user has no own endpoint / order is tokens_only
  "byo_failed", // 502 the user's own endpoint failed (details.status); never charged
  "byo_limit_reached", // 402 own endpoint's monthly token limit reached and nothing to fall back to
  "provider_error", // 502 upstream provider failed (details.status, details.providerType)
  "provider_timeout", // 504 upstream did not answer in time
  "provider_out_of_credit", // 503 the center's own account with that provider is out of credit; nothing charged, not retryable until an admin tops up (details.provider, details.model)
  "provider_rate_limited", // 429 an upstream rate limit; retryable (Retry-After)
  "provider_overloaded", // 503 the provider is overloaded; retryable
  "rate_limited", // 429 per-key/per-user rate, or the per-user in-flight cap (Retry-After)
  "payments_unavailable", // 503 Stripe not configured on the center
  "purchase_too_small", // 400 below the currency minimum (details.minimumCents)
  "refund_not_available", // 409 nothing of the purchase is unspent (or it is not paid); with action "wait" while a call of the user's is running
  "refund_amount_invalid", // 400 creditMicros not a positive whole number, more than the purchase holds unspent, or less than a cent's worth (details.refundableCreditMicros)
  "refund_refused_by_processor", // 409 Stripe will not refund the payment to its original method (too old, method not refundable); nothing was taken
  "no_card", // 409 auto-refill without a saved card
  "conflict", // 409 idempotency key reused with another body, etc.
  "center_unavailable", // 503 from the center, or synthesized by the SDK when it cannot reach it
  "internal_error", // 500
] as const
export type ErrorCode = (typeof ERROR_CODES)[number]

export const ERROR_STATUS: Record<ErrorCode, number> = {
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

/**
 * Codes a client may retry (after `Retry-After` / `retryAfterSeconds` where given). Notably NOT
 * `provider_out_of_credit`: the center's own account with the provider is empty, so retrying
 * changes nothing until the operator tops it up; an app shows the error and moves on.
 */
export const RETRYABLE_ERROR_CODES: readonly ErrorCode[] = [
  "rate_limited",
  "provider_rate_limited",
  "provider_overloaded",
  "provider_timeout",
  "center_unavailable",
]

export type Capability = "tools" | "streaming" | "vision" | "json" | "voice"

export type TokenErrorDetail = {
  code: ErrorCode
  /**
   * The code string the center actually sent, kept when it is one this client does not know
   * (`code` is then its status class's). Absent when `code` is the center's own.
   */
  centerCode?: string
  /** English sentence safe to show a user; never contains keys, provider bodies or other users. */
  message: string
  /** insufficient_balance / capability_unavailable: what the app should offer. */
  action?: "buy_tokens" | "configure_own" | "wait"
  capability?: Capability
  provider?: ProviderId
  /** provider_out_of_credit: the model the refused call asked for. */
  model?: string
  minimumCents?: Cents
  retryAfterSeconds?: number
  /** Upstream HTTP status for provider_error / byo_failed. */
  status?: number
  /** refund_not_available / refund_amount_invalid: what the purchase could refund now. */
  refundableCreditMicros?: Micros
  /** invalid_request: JSON path of the offending field. */
  path?: string
  callId?: string
}

/** App API (`/api/v1/*`) error body. */
export type TokenErrorBody = { error: TokenErrorDetail }

/**
 * Gateway error bodies keep the provider's shape so provider SDKs parse them, plus
 * `token_center`. `x-token-error` header carries the code too.
 *  - /v1/messages:          { type: "error", error: { type, message }, token_center }
 *  - /v1/chat/completions:  { error: { message, type, code }, token_center }
 * A provider's own error (4xx from Anthropic/OpenAI) is passed through with its status and body,
 * and `token_center: { code: "provider_error", status }` added.
 */
export type GatewayAnthropicError = {
  type: "error"
  error: { type: string; message: string }
  token_center: TokenErrorDetail
}
export type GatewayOpenAIError = {
  error: { message: string; type: string; code: string | null }
  token_center: TokenErrorDetail
}

// ---------------------------------------------------------------------------------------------
// Shared vocabulary
// ---------------------------------------------------------------------------------------------

/** Providers the center talks to with its own keys. Airdrops/grants lock to one of these. */
export type ProviderId = "anthropic" | "openai" | "elevenlabs" | "orq"
export type Protocol = "anthropic" | "openai"
export type Source = "tokens" | "own"
/** Per user, as apps with a bring-your-own model have it. Default for a user with an own endpoint: own_then_tokens. */
export type BackendOrder =
  "tokens_then_own" | "own_then_tokens" | "tokens_only" | "own_only"
export type Currency = "eur" | "usd"

export type Attribution = {
  purpose?: string
  activity?: string
  scope?: string
  job?: string
  subject?: string
  correlation?: string
}

// ---------------------------------------------------------------------------------------------
// Balance
// ---------------------------------------------------------------------------------------------

/** A restricted bucket: an airdrop share or an admin grant. Fee-free, always locked to one provider. */
export type GrantLot = {
  id: string
  kind: "airdrop" | "grant"
  /** The one provider this lot pays for (airdrops and grants alike; there is no "any provider" lot). */
  provider: ProviderId
  grantedMicros: Micros
  spentMicros: Micros
  remainingMicros: Micros
  expiresAt: IsoTime | null
  /** Admin's reason/note, shown to the user only if the app chooses to. */
  reason: string | null
  createdAt: IsoTime
}

export type BalanceSummary = {
  /** Everything spendable now on some provider: unexpired lots + purchased. May be <= 0. */
  availableMicros: Micros
  /** General purchased credit. Never negative: a shortfall is absorbed by the center (README "Shortfall"). */
  purchasedMicros: Micros
  /** Sum of unexpired lot remainders. */
  grantsMicros: Micros
}

export type Balance = BalanceSummary & {
  userId: string
  /** Whether the center has seen this user yet (false → all zeros). */
  known: boolean
  /** Spendable per provider: lots locked to it + purchased. */
  byProvider: Record<ProviderId, Micros>
  lots: GrantLot[]
  /** Earliest expiry among lots with something left. */
  nextExpiry: { at: IsoTime; micros: Micros } | null
  /** The app's display unit (e.g. "credits" at 1_000_000 per dollar). */
  unit: AppUnit
  /** Fee now in force, basis points (2000 = 20%), for "a token buys less than a dollar of model" copy. */
  feeBps: number
  autoRefill: { enabled: boolean; pending: boolean } | null
}

export type AppUnit = { one: string; many: string; perDollar: number }

// ---------------------------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------------------------

export type UpsertUserRequest = {
  /** Verified email only. */
  email?: string | null
  displayName?: string | null
}
export type AppUser = {
  userId: string
  email: string | null
  displayName: string | null
  createdAt: IsoTime
  lastSeenAt: IsoTime | null
}

// ---------------------------------------------------------------------------------------------
// Calls (the ledger)
// ---------------------------------------------------------------------------------------------

export type CallUsage = {
  /** The whole prompt, cache included (Anthropic: input + cache_read + cache_creation). */
  inputTokens: number
  outputTokens: number
  /** Part of inputTokens served from cache. */
  cacheReadTokens: number
  /** Part of inputTokens written to cache (5m + 1h). */
  cacheWriteTokens: number
  /** Part of cacheWriteTokens kept an hour. */
  cacheWrite1hTokens: number
  /** Part of cacheWriteTokens kept five minutes (cacheWriteTokens - cacheWrite1hTokens). The center always fills it. */
  cacheWrite5mTokens?: number
  reasoningTokens?: number
  totalTokens: number
  /** Non-token units: speech is metered in characters. */
  units?: { tts_chars?: number }
  inferenceGeo?: string
  speed?: string
  serviceTier?: string
}

export type CallStatus = "admitted" | "charged" | "failed" | "lost"
export type CallEndpoint = "messages" | "chat_completions" | "speech"

/** What a finished call took. Also the trailer event's data. */
export type CallCharge = {
  callId: string
  status: CallStatus
  source: Source
  model: string
  usage: CallUsage
  costMicros: Micros
  feeMicros: Micros
  /** cost + fee: what the call came to. */
  chargedMicros: Micros
  /** Taken from lots (fee-free). */
  fromGrantsMicros: Micros
  /** Asked of purchased, fee included. */
  fromPurchasedMicros: Micros
  /**
   * Part of fromPurchasedMicros the user did not have, written off by the center as house loss
   * (purchased stops at zero). What the wallet actually lost is chargedMicros - shortfallMicros.
   */
  shortfallMicros: Micros
  balanceAfterMicros: Micros
  /**
   * Present and true when the usage was estimated because the provider's final usage never
   * arrived (a stream cut short, an answer that broke off): the prompt from what the provider
   * reported or the request's size, the answer from the text relayed, or max_tokens at worst.
   */
  estimated?: boolean
}

/**
 * The charge as a non-streamed gateway response's headers carry it (`x-token-call-id`,
 * `-source`, `-model`, `-cost-micros`, `-fee-micros`, `-charged-micros`, `-balance-micros`):
 * what `chargeFromHeaders` in `@kaperkunde/tokens/server` returns. For the full `CallCharge`
 * (usage, the split between lots and purchased, the shortfall) read `GET /api/v1/calls/:id`.
 */
export type HeaderCharge = Pick<
  CallCharge,
  | "callId"
  | "source"
  | "model"
  | "costMicros"
  | "feeMicros"
  | "chargedMicros"
  | "balanceAfterMicros"
>

/** A call as the app API answers it: always keyed `callId` (there is no `id` field). */
export type CallRecord = CallCharge & {
  userId: string
  endpoint: CallEndpoint
  provider: ProviderId | "own"
  requestedModel: string
  stream: boolean
  attribution: Attribution
  /** For own calls: the user's endpoint host (never the key). */
  ownHost?: string
  error: TokenErrorDetail | null
  createdAt: IsoTime
  finishedAt: IsoTime | null
  latencyMs: number | null
}

export type CallsQuery = {
  limit?: number // 1..200, default 50
  cursor?: string
  since?: IsoTime
  scope?: string
  job?: string
  correlation?: string
  purpose?: string
  source?: Source
}
export type CallsPage = {
  calls: CallRecord[]
  nextCursor: string | null
  /** Sums over the whole filter, not just the page. */
  totals: {
    count: number
    costMicros: Micros
    feeMicros: Micros
    chargedMicros: Micros
    inputTokens: number
    outputTokens: number
    cacheReadTokens: number
    cacheWriteTokens: number
    /** Of cacheWriteTokens, kept five minutes / an hour. The center always fills both. */
    cacheWrite5mTokens?: number
    cacheWrite1hTokens?: number
    totalTokens: number
  }
}

// ---------------------------------------------------------------------------------------------
// Routing (which backend a call should use)
// ---------------------------------------------------------------------------------------------

export type RouteRequest = {
  userId: string
  /** The center model id the app would use on tokens (its role's model). */
  model: string
  /** What the call needs; an own endpoint lacking one falls back to tokens. */
  needs?: Capability[]
}

export type RouteDecision = {
  source: Source
  /** `anthropic` → use /v1/messages; `openai` → /v1/chat/completions. Own is always `openai`. */
  protocol: Protocol
  /** The model to send: the requested one, or on `own` the requested one if listed there, else the endpoint's default. */
  model: string
  /** Value for x-token-backend. */
  backend: Source
  /** Set when the user's order was not followed as written. */
  fallback: null | {
    reason: "capability" | "own_limit" | "own_unusable" | "no_balance"
    capability?: Capability
  }
  availableMicros: Micros
}

// ---------------------------------------------------------------------------------------------
// Models, prices, voices
// ---------------------------------------------------------------------------------------------

export type ModelPrice = {
  /** USD per million tokens. Decimal strings to keep sub-cent precision exact ("3", "0.30"). */
  inputUsdPerM: string
  outputUsdPerM: string
  cacheReadUsdPerM: string
  cacheWriteUsdPerM: string
  cacheWrite1hUsdPerM: string
  longPromptTokens: number | null
  longPromptFactor: string | null
  fastFactor: string | null
  effectiveFrom: IsoTime
}

export type ModelInfo = {
  id: string
  displayName: string
  provider: ProviderId
  protocol: Protocol
  capabilities: Capability[]
  contextTokens: number | null
  /** Always present: unpriced models are not listed (and are refused). */
  price: ModelPrice
}

/**
 * A voice an app may use (`GET /api/v1/voices`). `GET /api/v1/voices/:id/sample` answers a short
 * mp3 of it saying a fixed line, for a "play a sample" button: made once on the house's account,
 * kept, and charged to nobody (no call, no wallet).
 */
export type VoiceInfo = {
  id: string
  name: string
  provider: ProviderId
  /** USD per million characters. */
  usdPerMChars: string
  /** The app's default voice, used when a speech request names none. */
  isDefault: boolean
}

/**
 * What an app lets its users buy (set per app on the center): suggested packs, whether only
 * the packs may be bought, and the bounds checkout enforces. Amounts are cents of whichever
 * currency the user pays in (e.g. packs [500, 1000, 2500, 5000] with packsOnly true).
 */
export type PurchaseOptions = {
  packsCents: Cents[]
  packsOnly: boolean
  /** The larger of the app's own minimum and the sale price's (500 by default). */
  minimumCents: Cents
  maximumCents: Cents
}

export type AppInfo = {
  id: string
  name: string
  unit: AppUnit
  purchaseOptions: PurchaseOptions
  feeBps: number
  lowBalanceMicros: Micros
  maxInFlightPerUser: number
  livemode: boolean
  /** Origins checkout/card success and cancel URLs must start with. */
  returnOrigins: string[]
}

// ---------------------------------------------------------------------------------------------
// Purchases, auto-refill, card
// ---------------------------------------------------------------------------------------------

export type SalePrice = {
  currency: Currency
  /** Cents that buy one dollar of credit (1_000_000 micros). EUR includes VAT; USD is before sales tax. */
  centsPerDollar: number
  taxBehavior: "inclusive" | "exclusive"
  minimumCents: Cents
  effectiveFrom: IsoTime
}
export type SalePrices = {
  prices: SalePrice[]
  feeBps: number
  paymentsAvailable: boolean
  /** This app's packs and bounds; checkout refuses an amount outside them. */
  options: PurchaseOptions
}

export type CheckoutRequest = {
  currency: Currency
  /**
   * Within the app's PurchaseOptions: below `minimumCents` is `purchase_too_small`; above
   * `maximumCents`, or not one of `packsCents` when `packsOnly`, is `invalid_request` (path
   * `amountCents`).
   */
  amountCents: Cents
  /** Must start with one of the app's returnOrigins. `{PURCHASE_ID}` is substituted. */
  successUrl: string
  cancelUrl: string
  /** Save the card for auto-refill (setup_future_usage off_session). */
  saveCard?: boolean
  locale?: string
}
export type CheckoutSession = {
  purchaseId: string
  /**
   * Where to send the browser: the center's own start page (`/checkout/<purchaseId>`), which
   * redirects to Stripe Checkout, and to which Stripe returns before the center sends the
   * browser on to `successUrl` / `cancelUrl`.
   */
  url: string
  expiresAt: IsoTime
  /** Micros the purchase will credit, worked out at the price in force now. */
  creditMicros: Micros
}

export type PurchaseStatus = "open" | "paid" | "failed" | "expired"
export type Purchase = {
  id: string
  kind: "checkout" | "refill"
  status: PurchaseStatus
  currency: Currency
  amountCents: Cents
  taxCents: Cents | null
  totalCents: Cents | null
  creditMicros: Micros
  failure: string | null
  createdAt: IsoTime
  paidAt: IsoTime | null
  /**
   * The refund figures, on `GET purchases`, `GET purchases/:id` (a paid purchase),
   * `purchase.refunded` and `purchase.refund_failed` (absent elsewhere, e.g. on
   * `purchase.completed` and in history). Refundable: what of this purchase's credit is still
   * unspent (bought credit is spent oldest purchase first, so the unspent balance belongs to the
   * newest purchases; credit the admin added by hand is spent last and never refundable), and
   * the money a refund of all of it would give back. Refunded: what refunds that did not fail
   * accounted for and gave back.
   */
  refundableCreditMicros?: Micros
  refundableCents?: Cents
  refundedCreditMicros?: Micros
  refundedCents?: Cents
  /**
   * What the buyer actually paid in their own currency (Stripe Adaptive Pricing), in that
   * currency's minor units, e.g. "cad" 1370 for a $10.00 purchase. Present only when they paid in
   * a currency other than `currency`; absent for older purchases.
   */
  presentmentCurrency?: string
  presentmentTotalCents?: Cents
  /**
   * With the refund figures, when `presentmentCurrency` is set: about what a refund of
   * `refundableCents` returns in the buyer's currency. Approximate: Stripe refunds the exact
   * amount at the payment's original exchange rate and rounds it itself.
   */
  refundablePresentmentCents?: Cents
}

/** `GET /api/v1/users/:userId/purchases`: paid purchases, newest first, with refund figures. */
export type PurchasesPage = { purchases: Purchase[]; nextCursor: string | null }

// ---------------------------------------------------------------------------------------------
// Refunds of unspent bought credit
// ---------------------------------------------------------------------------------------------

/**
 * `POST /api/v1/users/:userId/purchases/:purchaseId/refund`. Omit `creditMicros` to refund all
 * of the purchase's unspent credit; otherwise a positive whole number of micros, at most
 * `refundableCreditMicros`. `Idempotency-Key` is honoured (per purchase).
 */
export type RefundRequest = { creditMicros?: Micros }

/**
 * pending: the credit is off the balance and Stripe has not yet confirmed the money went back
 * (a slow payment method, or Stripe could not be reached; the center settles it).
 * succeeded: Stripe refunded it. failed: Stripe refused or the refund failed; the credit was put
 * back on the balance.
 */
export type RefundStatus = "pending" | "succeeded" | "failed"
export type Refund = {
  id: string
  purchaseId: string
  status: RefundStatus
  /**
   * The purchase's credit the refund accounts for. An app's or the admin's refund took all of it
   * off the balance (and put it back if it failed). A refund made in Stripe (`initiatedBy:
   * "stripe"`) takes off only what is left unspent: purchased never goes below zero, so for
   * credit already spent less (possibly nothing) left the balance.
   */
  creditMicros: Micros
  /** What goes back to the buyer, tax included: pro rata of what was paid, rounded down to the cent. */
  amountCents: Cents
  currency: Currency
  /**
   * When the buyer paid in another currency: the money back in theirs, in its minor units
   * (Stripe's own figure for a refund made in Stripe, else approximate). Absent otherwise.
   */
  presentmentAmountCents?: Cents
  presentmentCurrency?: string
  /** app: asked through the API; admin: the admin, for a support request; stripe: made in Stripe itself. */
  initiatedBy: "app" | "admin" | "stripe"
  /** Why it failed, in words a user may be shown; null unless failed. */
  failure: string | null
  createdAt: IsoTime
  settledAt: IsoTime | null
}

export type AutoRefill = {
  enabled: boolean
  /** Refill when a charge that took from purchased leaves purchased below this. */
  thresholdMicros: Micros
  amountCents: Cents
  currency: Currency
  /** Cap per calendar month (UTC), counted at amountCents before US sales tax. */
  monthlyMaxCents: Cents
  card: { label: string } | null
  pending: boolean
  failedAt: IsoTime | null
}
/** The only fields `PUT autorefill` accepts; anything else (a card, a payment method) is `invalid_request`. */
export type AutoRefillInput = Pick<
  AutoRefill,
  "enabled" | "thresholdMicros" | "amountCents" | "currency" | "monthlyMaxCents"
>

export type CardSetupRequest = {
  successUrl: string
  cancelUrl: string
  currency?: Currency
}
export type CardSetupSession = { url: string; expiresAt: IsoTime }

// ---------------------------------------------------------------------------------------------
// Bring your own endpoint (one per user)
// ---------------------------------------------------------------------------------------------

/**
 * How the center treats `tool_choice` when proxying to the user's endpoint (an app's
 * own-key setting): `auto` passes the request through as sent; `required` turns a request
 * that carries `tools` with `tool_choice` absent or "auto" into `tool_choice: "required"`, for
 * endpoints whose models only call a tool when told to.
 */
export type ToolChoice = "auto" | "required"

export type OwnEndpoint = {
  /** https, OpenAI-compatible, ending before /chat/completions (e.g. https://openrouter.ai/api/v1). */
  baseUrl: string
  hasKey: boolean
  /** Last 4 characters of the key, for "sk-…a1b2". */
  keyHint: string | null
  models: string[]
  defaultModel: string
  capabilities: Capability[]
  toolChoice: ToolChoice
  /** Tokens per calendar month (UTC); null = no limit. */
  monthlyTokenLimit: number | null
  usedThisMonth: number
  periodEndsAt: IsoTime
  order: BackendOrder
  lastTest: OwnEndpointTest | null
}
export type OwnEndpointInput = {
  baseUrl: string
  /** Omit to keep the stored key; null to remove it. Write-only: never returned. */
  apiKey?: string | null
  models: string[]
  defaultModel?: string
  capabilities: Capability[]
  /** Omitted: "auto". */
  toolChoice?: ToolChoice
  monthlyTokenLimit: number | null
  order: BackendOrder
}

/** GET own-endpoint answers 200 with the JSON `null` for a user with none (never 404). */
export type OwnEndpointResponse = OwnEndpoint | null
export type OwnEndpointTest = {
  ok: boolean
  at: IsoTime
  latencyMs: number | null
  /** Models the endpoint's GET /models listed, where it has one. */
  models: string[] | null
  error: { code: "byo_failed"; message: string; status?: number } | null
}
/** Set just the order (also for users with no own endpoint: only tokens_only is then accepted). */
export type BackendOrderInput = { order: BackendOrder }

// ---------------------------------------------------------------------------------------------
// History (money in and out of the wallet other than calls)
// ---------------------------------------------------------------------------------------------

export type HistoryEntry =
  | { type: "purchase"; at: IsoTime; purchase: Purchase }
  | { type: "grant"; at: IsoTime; lot: GrantLot }
  | { type: "expiry"; at: IsoTime; lotId: string; expiredMicros: Micros }
  | { type: "adjustment"; at: IsoTime; micros: Micros; reason: string }
  /** Added 2026-11-24. A client must skip an entry `type` it does not know. */
  | { type: "refund"; at: IsoTime; refund: Refund }
export type HistoryPage = { entries: HistoryEntry[]; nextCursor: string | null }

// ---------------------------------------------------------------------------------------------
// Gateway request bodies (subset the center reads; everything else passes through untouched)
// ---------------------------------------------------------------------------------------------

/** POST /v1/messages: Anthropic Messages API, passed through byte-for-byte except `model` is checked. */
export type AnthropicMessagesRequest = {
  model: string
  max_tokens: number
  stream?: boolean
  [key: string]: unknown
}
/** POST /v1/chat/completions: OpenAI Chat Completions. On streams the center forces stream_options.include_usage. */
export type ChatCompletionsRequest = {
  model: string
  stream?: boolean
  stream_options?: { include_usage?: boolean }
  tools?: unknown[]
  [key: string]: unknown
}
/** POST /v1/audio/speech: OpenAI speech shape. Returns audio bytes. */
export type SpeechRequest = {
  /** Text, 1..4096 characters; metered per character (Unicode code points). */
  input: string
  /** A center voice id (GET /api/v1/voices); omitted = the app's default voice. */
  voice?: string
  /** Ignored unless the voice allows a choice; the voice carries its provider model. */
  model?: string
  response_format?: "mp3" | "opus" | "wav"
  speed?: number
  /**
   * BCP-47 tag of the language the text is in, e.g. "nl-NL"; optional (leaving it out behaves
   * exactly as before). At most 35 characters that `Intl.getCanonicalLocales` accepts, else
   * `invalid_request` (path `language`). A Realtime voice is told the language; an ElevenLabs
   * model that enforces one (Turbo v2.5, Flash v2.5) gets its base language; other voices ignore it.
   */
  language?: string
}

/** GET /v1/models: one list both SDK families can read. */
export type GatewayModelList = {
  object: "list"
  data: Array<{
    id: string
    object: "model"
    type: "model"
    display_name: string
    created: number
    created_at: IsoTime
    owned_by: ProviderId | "own"
  }>
  has_more: false
  first_id: string | null
  last_id: string | null
}

// ---------------------------------------------------------------------------------------------
// Webhooks (center -> app)
// ---------------------------------------------------------------------------------------------

export type WebhookEnvelope<TYPE extends string, DATA> = {
  /** `evt_…`, unique; deliveries of one event share it. Dedupe on it. */
  id: string
  type: TYPE
  createdAt: IsoTime
  appId: string
  livemode: boolean
  data: DATA
}

export type GrantReceivedEvent = WebhookEnvelope<
  "grant.received",
  {
    userId: string
    source: "airdrop" | "grant"
    lot: GrantLot
    /** Airdrop id when source = airdrop. */
    airdropId: string | null
    /**
     * Present and `true` only on the app's welcome grant, given once when the center first
     * created the user (`source` is still `"grant"`). Absent on every other grant and airdrop.
     */
    welcome?: true
    /**
     * Present only on a waiting-list bonus. `welcomeMail` is true when the app sends a welcome
     * mail that names the bonus (`via: "admin"`), so a receiver skips its own notice then and
     * only then.
     */
    waitlist?: { entryId: string; via: WaitlistVia; welcomeMail: boolean }
    /** Present only on a referral bonus: which redemption it is for, and on whose side. */
    referral?: { redemptionId: string; role: "referrer" | "referred" }
    balance: BalanceSummary
  }
>
export type PurchaseCompletedEvent = WebhookEnvelope<
  "purchase.completed",
  { userId: string; purchase: Purchase; balance: BalanceSummary }
>
/** A charge or expiry took availableMicros from >= app.lowBalanceMicros to below it (once per crossing). */
export type BalanceLowEvent = WebhookEnvelope<
  "balance.low",
  { userId: string; thresholdMicros: Micros; balance: BalanceSummary }
>
/** availableMicros went to <= 0 (once per crossing). Apps pause work. */
export type BalanceEmptyEvent = WebhookEnvelope<
  "balance.empty",
  { userId: string; balance: BalanceSummary }
>
/** An off-session refill failed; auto-refill has been turned off. */
export type AutoRefillFailedEvent = WebhookEnvelope<
  "autorefill.failed",
  { userId: string; purchaseId: string | null; reason: string }
>
/** A lot passed its expiry with something left. */
export type GrantExpiredEvent = WebhookEnvelope<
  "grant.expired",
  {
    userId: string
    lot: GrantLot
    expiredMicros: Micros
    balance: BalanceSummary
  }
>

/**
 * Money went back to the buyer for some of a purchase's credit: an app's or the admin's refund
 * Stripe confirmed, or one made in Stripe itself. `balance` is after it (for a refund made in
 * Stripe of credit already spent, less than `refund.creditMicros` left the balance).
 */
export type PurchaseRefundedEvent = WebhookEnvelope<
  "purchase.refunded",
  {
    userId: string
    purchase: Purchase
    refund: Refund
    balance: BalanceSummary
  }
>
/**
 * A refund the app had been told was made, or was pending (a 202, or a refund made in Stripe),
 * failed after all: the money did not go back, and its credit is back on the balance (`refund`
 * has `status: "failed"`, `balance` is after). Not sent for a refusal the refund request itself
 * answered (`refund_refused_by_processor`).
 */
export type PurchaseRefundFailedEvent = WebhookEnvelope<
  "purchase.refund_failed",
  {
    userId: string
    purchase: Purchase
    refund: Refund
    balance: BalanceSummary
  }
>

export type WebhookEvent =
  | GrantReceivedEvent
  | PurchaseCompletedEvent
  | PurchaseRefundedEvent
  | PurchaseRefundFailedEvent
  | BalanceLowEvent
  | BalanceEmptyEvent
  | AutoRefillFailedEvent
  | GrantExpiredEvent
  | WaitlistAcceptedEvent
  | WaitlistJoinedEvent
  | WaitlistDigestEvent
  | InviteSendEvent
  | ReferralQualifiedEvent
export type WebhookEventType = WebhookEvent["type"]

export const WEBHOOK_EVENT_TYPES: readonly WebhookEventType[] = [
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
]

/** Retry schedule after a non-2xx or a timeout (10 s): then the delivery is dead (admin may replay). */
export const WEBHOOK_RETRY_SECONDS = [
  60, 300, 1800, 7200, 21600, 43200, 86400,
] as const

// ---------------------------------------------------------------------------------------------
// Waiting list (CHANGES 46-50, added 2026-12)
// ---------------------------------------------------------------------------------------------

export const WAITLIST_STATUSES = ["waiting", "accepted", "rejected"] as const
export type WaitlistStatus = (typeof WAITLIST_STATUSES)[number]

/**
 * How an entry got past the list. `admin`: accepted in the center (page or admin MCP); `open`:
 * the app's list was open when it joined; `import`: brought in by a backfill; anything else is
 * the app's own word for a way in that skips the list (`invite`, `friend`, `beta-reader`,
 * `guest`, `admin_email`).
 */
export type WaitlistVia = "admin" | "open" | "import" | (string & {})

/** One provider's bonus for an accepted entry. A 0 amount is never stored. */
export type WaitlistBonus = {
  provider: ProviderId
  micros: Micros
  /** When the lot expires, or null for never; null too until the grant is given. */
  expiresAt: IsoTime | null
  /** The grant once given; null while it waits for the app to name the user (an email-only entry). */
  grantId: string | null
}

export type WaitlistEntry = {
  /** `wl_…` */
  id: string
  /** Lower-cased and trimmed by the center. */
  email: string
  emailVerified: boolean
  /** The app's stable id for the person (its auth user id), once there is an account. */
  externalId: string | null
  /** The center user the bonus goes to when it is not `externalId`. */
  walletUserId: string | null
  displayName: string | null
  /** Where they joined: `signup`, `landing`, `waitlist-form`, `import`, … (the app's word). */
  source: string | null
  /** What the app's form asked, for the admin (pcp.gg: use case, platform). At most 10 keys. */
  details: Record<string, string>
  status: WaitlistStatus
  via: WaitlistVia | null
  joinedAt: IsoTime
  /** When it was accepted or rejected. */
  decidedAt: IsoTime | null
  bonus: WaitlistBonus[]
  /** The invite code that brought the entry in, if one did. */
  inviteCodeId: string | null
}

export type JoinWaitlistRequest = {
  email: string
  /** True only when the app has verified the address. Only ever moves false -> true. */
  emailVerified?: boolean
  externalId?: string | null
  walletUserId?: string | null
  displayName?: string | null
  source?: string | null
  details?: Record<string, string> | null
  /**
   * The app already let them in another way (an invite, a friend, a guest device, the admin's
   * own address): recorded as accepted with this `via`, given the app's default bonus, the admin
   * told; no webhook back.
   */
  admitted?: { via: string } | null
  /** An invite code or referral link's code; never fails the join (the answer says what it did). */
  invite?: string | null
}
export type JoinWaitlistResponse = {
  entry: WaitlistEntry
  /** True only on the request that created the entry: the one that should mail the applicant. */
  created: boolean
  /** Only when the request carried `invite`. */
  invite?: InviteOutcome
}

export type WaitlistQuery = {
  externalId?: string
  email?: string
  status?: WaitlistStatus
  /** Entries changed after this moment (a polling cursor), oldest first. */
  updatedSince?: IsoTime
  /** 1..200, default 50. */
  limit?: number
  cursor?: string
}
export type WaitlistPage = { entries: WaitlistEntry[]; next: string | null }

/** Backfill: up to 500 rows; never mails, never grants; `joinedAt` is honoured; `admitted` gives via `import`… or the via named. */
export type ImportWaitlistRequest = {
  entries: (JoinWaitlistRequest & { joinedAt?: IsoTime | null })[]
}
export type ImportWaitlistResponse = {
  created: number
  updated: number
  entries: WaitlistEntry[]
}

/** The admin accepted an entry in the center. Not sent for `admitted` reports, open joins or imports. */
export type WaitlistAcceptedEvent = WebhookEnvelope<
  "waitlist.accepted",
  {
    /** `walletUserId ?? externalId ?? null`, for receivers that key on `userId`. */
    userId: string | null
    entry: WaitlistEntry
    /** The bonus as decided (each grant follows as its own `grant.received`). */
    bonus: WaitlistBonus[]
    /** Only for an app with `inviteOnAccept`: the personal invite the acceptance carries. */
    invite?: { code: string; url: string | null; expiresAt: IsoTime }
  }
>

/**
 * A sign-up the admin should hear of (CHANGES 68; only apps with `signupMail`). The app mails its
 * own admins, in its own brand; the center mails them itself only if the app could not.
 */
export type WaitlistJoinedEvent = WebhookEnvelope<
  "waitlist.joined",
  {
    /** `walletUserId ?? externalId ?? null`. */
    userId: string | null
    /** `status` "waiting", or "accepted" with `via` (open, an invitation, ...): nothing to do then. */
    entry: WaitlistEntry
    /** People waiting for this app now. */
    waiting: number
    /** The center's admin page for this entry. */
    reviewUrl: string
    /** The admin's test send (`send_signup_alert_test`): `entry` is a made-up sample. */
    test?: true
  }
>

/** More than 20 sign-ups were due at once: one notice instead of one each. No personal data (CHANGES 68). */
export type WaitlistDigestEvent = WebhookEnvelope<
  "waitlist.digest",
  {
    userId: null
    count: number
    waitingNew: number
    admittedNew: number
    waiting: number
    /** The center's waiting-list page. */
    reviewUrl: string
  }
>

// ---------------------------------------------------------------------------------------------
// Users: a stable id (CHANGES 51-52, added 2026-12)
// ---------------------------------------------------------------------------------------------

/**
 * Re-key one of the app's users: everything the center holds for `:userId` (wallet, lots,
 * calls, purchases, refunds, card, auto-refill, own endpoint) answers to `to` from now on, and
 * `:userId` stays an alias of it, so a request or a webhook in flight under the old id lands
 * in the same wallet.
 */
export type RenameUserRequest = {
  to: string
  /** The person's verified address, to find other users of this app that may be theirs. */
  email?: string | null
}
export type RenameUserResponse = {
  /** renamed: moved now; already: `:userId` is already an alias of `to` (or `to` alone exists); absent: neither exists, nothing to move. */
  status: "renamed" | "already" | "absent"
  user: AppUser | null
  /** Other users of this app with that verified email (not aliases of `to`): candidates for the admin to merge. */
  sameEmail: string[]
}

// ---------------------------------------------------------------------------------------------
// Invite codes and referrals (CHANGES 54-62, added 2026-12)
// ---------------------------------------------------------------------------------------------

/** Why a code (or a referrer) did not bring this person in. */
export const INVITE_REFUSALS = [
  "unknown", // no such code, or not valid in this app
  "expired", // the code, its app row, or its campaign has ended
  "used_up",
  "withdrawn", // revoked, archived campaign, or a paused referral link
  "other_address", // a personal code for another address
  "own_code", // a referral to oneself
  "no_allowance", // the referrer has no invites left
] as const
export type InviteRefusal = (typeof INVITE_REFUSALS)[number]
export type InviteKind = "code" | "referral"

/** What a join's (or a referral's) code did. */
export type InviteOutcome =
  | {
      status: "used"
      codeId: string | null
      campaignId: string
      kind: InviteKind
      redemptionId: string
    }
  | { status: "not_needed"; codeId: string | null; campaignId: string } // already in by it; no use taken
  | { status: "refused"; reason: InviteRefusal }

// JoinWaitlistRequest gains:   invite?: string | null       (never fails the join)
// JoinWaitlistResponse gains:  invite?: InviteOutcome         (only when the request carried `invite`)
// WaitlistEntry gains:         inviteCodeId: string | null
// GrantReceivedEvent.data gains: referral?: { redemptionId: string; role: "referrer" | "referred" }

/** GET /api/v1/invites/check?code=&email= : would this code let this address in now? Takes no use. */
export type InviteCheck =
  | {
      ok: true
      kind: InviteKind
      personal: boolean
      expiresAt: IsoTime | null
      /** Referral links: who gives it, and the app's scope and label (SG: the guild). */
      ownerId: string | null
      scope: string | null
      label: string | null
    }
  | { ok: false; reason: InviteRefusal }

export type Referral = {
  id: string // "rd_…"
  campaignId: string
  codeId: string | null
  referrerId: string | null // null once the referrer was forgotten
  referredId: string | null
  scope: string | null
  via: string
  status: "joined" | "qualified"
  credited: boolean | null
  firstForReferred: boolean
  joinedAt: IsoTime
  qualifiedAt: IsoTime | null
}

export type ReferralLink = {
  codeId: string
  code: string // as shown
  url: string | null // from the campaign's or app's template; null when neither is set
  scope: string | null
  label: string | null
  personal: boolean // a one-use code for `email`
  email: string | null // personal codes, until used
  active: boolean
  expiresAt: IsoTime | null
  createdAt: IsoTime
}

export type ReferralAllowanceView = {
  campaignId: string
  /** null = unlimited. */
  allowance: number | null
  used: number
  /** null = unlimited. */
  left: number | null
}

export type ReferralStats = {
  joined: number
  qualified: number
  credited: number
}

export type ReferralProgram = {
  campaignId: string
  name: string
  allowance: number | null
  admits: boolean
  qualifyOn: "join" | "app"
  creditCapPerMonth: number | null
  bonus: { referrer: WaitlistBonus[]; referred: WaitlistBonus[] } // grantId/expiresAt null here
}

/** POST /api/v1/referrals/links : the user's link (made if missing), or a personal code with `email`. */
export type ReferralLinkRequest = {
  userId: string
  scope?: string | null
  label?: string | null
  /** A one-use code for this address, taken from the allowance. */
  email?: string | null
}
export type ReferralLinkResponse = {
  link: ReferralLink
  allowance: ReferralAllowanceView
}

/** POST /api/v1/referrals/links/active : pause or resume a user's link(s) (SG: left / rejoined a guild). */
export type ReferralLinkActiveRequest = {
  userId: string
  scope?: string | null
  active: boolean
}

/**
 * POST /api/v1/referrals : a referral without a waiting-list join's code path: by `code` (an
 * existing user following a link) or by `referrerId` (LS: a friend invitation accepted). With
 * `admit`, the friend's waiting-list entry is accepted with that via when the referrer's allowance
 * allows (needs `email`).
 */
export type RecordReferralRequest = {
  code?: string | null
  referrerId?: string | null
  referredId: string
  scope?: string | null
  email?: string | null
  emailVerified?: boolean
  displayName?: string | null
  admit?: { via: string } | null
}
export type RecordReferralResponse = {
  outcome: InviteOutcome
  referral: Referral | null
  admitted: boolean
  entry: WaitlistEntry | null
}

/** POST /api/v1/referrals/qualify : the friend reached the app's milestone (qualifyOn "app"). */
export type QualifyReferralsRequest = {
  referredId: string
  /** Only referrals in these scopes qualify (SG: the guilds they are still in); absent = all. */
  scopes?: string[] | null
}
export type QualifyReferralsResponse = { referrals: Referral[] }

/** GET /api/v1/referrals?referrerId=|referredId=&scope=&status=&limit=&cursor= */
export type ReferralPage = { referrals: Referral[]; next: string | null }

/** POST /api/v1/invites/import (app key, <= 500 codes a call): the app's own data, once; idempotent. */
export type ImportInvitesRequest = {
  codes?: {
    code: string
    /** Campaign name; made (kind codes) if missing. Default "Imported from <App>". */
    campaign?: string | null
    note?: string | null
    email?: string | null
    maxUses: number | null // null = unlimited (referral links)
    uses: number
    expiresAt?: IsoTime | null
    revokedAt?: IsoTime | null
    createdAt?: IsoTime | null
    /** A referral link: whose, in the app's referral campaign. */
    owner?: {
      userId: string
      scope?: string | null
      label?: string | null
      active?: boolean
    } | null
    redemptions?: {
      externalId?: string | null
      email?: string | null
      redeemedAt: IsoTime
    }[]
  }[]
  /** Referral history (SG guild_referral; LS friends let in by an inviteBeta inviter). */
  referrals?: {
    code?: string | null
    referrerId: string | null
    referredId: string
    scope?: string | null
    via: string
    joinedAt: IsoTime
    qualifiedAt?: IsoTime | null
    credited?: boolean | null
  }[]
  /** Per-user allowances (LS inviteBeta users: null = unlimited). */
  allowances?: { userId: string; allowance: number | null }[]
}
export type ImportInvitesResponse = {
  campaigns: number
  created: number
  joined: number
  updated: number
  redemptions: number
  referrals: number
  allowances: number
  /** Codes refused (canonical collision, personal clash), by code text. */
  refused: { code: string; reason: string }[]
}

/** The admin asked the app to mail a personal invite (only apps with inviteMail). */
export type InviteSendEvent = WebhookEnvelope<
  "invite.send",
  {
    codeId: string
    code: string
    email: string
    url: string | null
    expiresAt: IsoTime | null
    campaignId: string
    note: string | null
  }
>

/** A referral qualified (qualifyOn "join": at the join). The app grants its own credit, deduped on `referral.id`. */
export type ReferralQualifiedEvent = WebhookEnvelope<
  "referral.qualified",
  { referral: Referral; credited: boolean; firstForReferred: boolean }
>

// WaitlistAcceptedEvent.data gains (App.inviteOnAccept only):
//   invite?: { code: string; url: string | null; expiresAt: IsoTime }
// WebhookEvent gains InviteSendEvent, ReferralQualifiedEvent; WEBHOOK_EVENT_TYPES gains both.
