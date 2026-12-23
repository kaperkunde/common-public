import { randomUUID } from "node:crypto"

import { clientIpFromHeaders } from "@kaperkunde/security"

import { wireFunnel } from "../core/funnel"
import { cleanPath, matchesAny } from "../core/path"
import { browserOf, deviceOf, isBot, osOf } from "../core/ua"
import {
  ATTR_KEY_PATTERN,
  EVENT_NAME_PATTERN,
  FUNNEL_KEY_PATTERN,
  JOURNEY_PATTERN,
  MAX_ATTR_VALUE,
  MAX_ATTRS,
  MAX_BATCH_EVENTS,
  MAX_HOST,
  MAX_REF,
  MAX_VALUE,
  type FunnelDefinition,
  type StatsConfigRequest,
  type StatsEvent,
  type StatsKind,
  type StatsPages,
} from "../core/types"
import {
  countryCode,
  defaultClientIp,
  defaultCountry,
  hostOf,
  isPrefetch,
  optedOut,
  readHeader,
  type HeaderBag,
} from "./headers"
import { visitorId } from "./visitor"

export type StatsOptions = {
  /** The Token Center's address. Without it (or `appKey`) everything is a no-op. */
  centerUrl?: string
  /** The app's key at the center. */
  appKey?: string
  /** The app's own secret for visitor ids. Without it visits carry no visitor id. */
  hmacSecret?: string
  /** Finds the country when the CDN did not say (a GeoLite2 lookup, say). */
  country?: (headers: HeaderBag) => string | Promise<string>
  /** The client address, when the default reading of the proxy headers is not right. */
  clientIp?: (headers: HeaderBag) => string
  /** Paths never recorded (`/admin/*`, `/api/*`). */
  ignore?: string[]
  /** Funnels the app declares: only their steps pass the beacon, and `syncConfig` sends them. */
  funnels?: FunnelDefinition[]
  /** Custom event names the beacon may record. */
  events?: string[]
  /** Home, lead and ignored pages, sent by `syncConfig`. */
  pages?: StatsPages
  /** Query parameters that may carry an invite or referral code (`ref`, `invite`). */
  refParams?: string[]
  /** Send a batch after this long, in ms. Default 5000. */
  flushMs?: number
  /** Send at once when this many wait. Default 100, at most 500. */
  maxBatch?: number
  /** Events kept in memory while the center cannot be reached. Default 5000. */
  maxQueue?: number
  /** Called with whatever went wrong. Never throws into a request. */
  onError?: (error: unknown) => void
  fetch?: typeof fetch
  /** How long to wait before the one retry, in ms. Default 500. */
  retryMs?: number
  now?: () => Date
}

export type TrackInput = {
  /** The page. A query string is read for `utm_*` and the ref parameters, then dropped. */
  path?: string
  /** The query when it is not part of `path`. */
  query?: string | URLSearchParams | Record<string, string | undefined>
  /** The referring address. Defaults to the request's `Referer`; pass "" for none. */
  referrer?: string
  host?: string
  /** The request's method: anything but GET or HEAD is not a page view. */
  method?: string
  journey?: string
  /** Whether this page view began the visit. Default: true, unless the request's own `Referer` is this site. */
  entry?: boolean
  utmSource?: string
  utmMedium?: string
  utmCampaign?: string
  ref?: string
  attrs?: Record<string, string | undefined>
}

export type StatsSyncResult =
  { ok: true } | { ok: false; status?: number; error?: string }

export type Stats = {
  readonly enabled: boolean
  readonly funnels: readonly FunnelDefinition[]
  readonly events: readonly string[]
  /** Records a page view. Resolves once it is queued; never rejects. */
  pageview(headers: HeaderBag, input?: TrackInput): Promise<void>
  /** Records a named event. */
  event(headers: HeaderBag, name: string, input?: TrackInput): Promise<void>
  /** Records a funnel step. Hand `journey` the client's id to join the browser's steps. */
  funnelStep(
    headers: HeaderBag,
    funnel: string,
    step: string,
    input?: TrackInput,
  ): Promise<void>
  /** Sends what is queued. Never rejects. */
  flush(): Promise<void>
  /** Declares the funnels and pages to the center (idempotent). Never rejects. */
  syncConfig(): Promise<StatsSyncResult>
  /** Whether the beacon may record this: a declared step or event name. */
  allows(kind: "step" | "event", funnelOrName: string, step?: string): boolean
  /** Does the path pass the ignore list? */
  tracked(path: string): boolean
  /** Who a request counts as for rate limits: today's visitor id, else the address (an IPv6 one's /64). */
  visitorKey(headers: HeaderBag): string
  /** Numbers for tests. */
  queued(): number
}

function clip(value: unknown, max = MAX_VALUE): string {
  return typeof value === "string" ? value.trim().slice(0, max) : ""
}

function queryOf(
  query: TrackInput["query"],
  path: string | undefined,
): URLSearchParams {
  const fromPath =
    path && path.includes("?") ? path.slice(path.indexOf("?")) : ""
  const params = new URLSearchParams(fromPath.split("#")[0])
  if (!query) return params
  if (typeof query === "string")
    return new URLSearchParams(query.replace(/^\?/, ""))
  if (query instanceof URLSearchParams) return query
  for (const [key, value] of Object.entries(query))
    if (value !== undefined) params.set(key, value)
  return params
}

/** The host of a referring address, `www.` dropped; "" for none or the site itself. */
function referrerHostOf(referrer: string, ownHost: string): string {
  if (!referrer) return ""
  try {
    const host = new URL(referrer).host.toLowerCase().replace(/^www\./, "")
    const own = ownHost.replace(/:\d+$/, "").replace(/^www\./, "")
    const bare = host.replace(/:\d+$/, "")
    return bare === own ? "" : bare
  } catch {
    return ""
  }
}

/** Whether a referring address is a page of this very site. */
function ownReferrer(referrer: string, ownHost: string): boolean {
  if (!referrer) return false
  try {
    const from = new URL(referrer).host.toLowerCase().replace(/^www\./, "")
    return from === ownHost.replace(/:\d+$/, "").replace(/^www\./, "")
  } catch {
    return false
  }
}

function cleanAttrs(
  attrs: Record<string, string | undefined> | undefined,
): Record<string, string> | undefined {
  if (!attrs) return undefined
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(attrs)) {
    if (Object.keys(out).length >= MAX_ATTRS) break
    if (!ATTR_KEY_PATTERN.test(key)) continue
    const text = clip(value, MAX_ATTR_VALUE)
    if (text) out[key] = text
  }
  return Object.keys(out).length ? out : undefined
}

function cleanRef(value: string | undefined): string {
  return (value ?? "")
    .trim()
    .replace(/[^\w.-]/g, "")
    .slice(0, MAX_REF)
}

export function createStats(options: StatsOptions = {}): Stats {
  const centerUrl = options.centerUrl?.replace(/\/+$/, "")
  const appKey = options.appKey
  const enabled = Boolean(centerUrl && appKey)
  const funnels = options.funnels ?? []
  const events = options.events ?? []
  const ignore = options.ignore ?? []
  const refParams = options.refParams ?? ["ref", "invite"]
  const flushMs = options.flushMs ?? 5000
  const maxBatch = Math.min(options.maxBatch ?? 100, MAX_BATCH_EVENTS)
  const maxQueue = options.maxQueue ?? 5000
  const doFetch = options.fetch ?? globalThis.fetch
  const now = options.now ?? (() => new Date())
  const retryMs = options.retryMs ?? 500
  const readClientIp = options.clientIp ?? defaultClientIp
  /** The client's address, an IPv6 one as its /64: a client usually holds all of it and changes address within it. */
  const clientIp = (headers: HeaderBag): string => {
    const address = readClientIp(headers).trim()
    return address && clientIpFromHeaders(new Headers(), { peer: address })
  }

  const report = (error: unknown) => {
    try {
      options.onError?.(error)
    } catch {
      // The error hook must not break a request either.
    }
  }

  let queue: StatsEvent[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let inFlight: Promise<void> = Promise.resolve()

  const headers = () => ({
    authorization: `Bearer ${appKey}`,
    "content-type": "application/json",
  })

  async function post(batch: StatsEvent[]): Promise<void> {
    const send = async () => {
      const res = await doFetch(`${centerUrl}/api/v1/stats/events`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ events: batch }),
        signal: AbortSignal.timeout(10_000),
      })
      // A refused batch will not be accepted by sending it again, bar a 5xx or 429.
      if (res.status >= 500 || res.status === 429)
        throw new Error(`stats: the center answered ${res.status}`)
      if (!res.ok)
        report(new Error(`stats: the center refused (${res.status})`))
    }
    try {
      await send()
    } catch {
      await new Promise((r) => setTimeout(r, retryMs))
      try {
        await send()
      } catch (error) {
        report(error)
      }
    }
  }

  function flush(): Promise<void> {
    if (timer) {
      clearTimeout(timer)
      timer = undefined
    }
    if (!enabled || queue.length === 0) return inFlight
    const taken = queue
    queue = []
    inFlight = inFlight.then(async () => {
      for (let i = 0; i < taken.length; i += MAX_BATCH_EVENTS) {
        await post(taken.slice(i, i + MAX_BATCH_EVENTS))
      }
    })
    return inFlight.catch(() => undefined)
  }

  function enqueue(event: StatsEvent) {
    queue.push(event)
    if (queue.length > maxQueue) queue = queue.slice(queue.length - maxQueue)
    if (queue.length >= maxBatch) {
      void flush()
    } else if (!timer) {
      timer = setTimeout(() => void flush(), flushMs)
      timer.unref?.()
    }
  }

  function tracked(path: string): boolean {
    const clean = cleanPath(path)
    return Boolean(clean) && !matchesAny(ignore, clean)
  }

  async function record(
    kind: StatsKind,
    bag: HeaderBag,
    input: TrackInput,
    named?: { name?: string; funnel?: string; step?: string },
  ): Promise<void> {
    try {
      if (!enabled) return
      if (optedOut(bag)) return
      if (isBot(readHeader(bag, "user-agent"))) return
      if (isPrefetch(bag)) return
      if (kind === "pageview" && input.method) {
        const method = input.method.toUpperCase()
        if (method !== "GET" && method !== "HEAD") return
      }
      const path = cleanPath(input.path ?? "")
      if (!path || !tracked(path)) return
      const host = (input.host ?? hostOf(bag))
        .trim()
        .toLowerCase()
        .replace(/:\d+$/, "")
      // No real host is longer, and the center drops the event outright.
      if (!host || host.length > MAX_HOST) return

      const query = queryOf(input.query, input.path)
      const ua = readHeader(bag, "user-agent")
      const at = now()
      let country = defaultCountry(bag)
      if (!country && options.country) {
        try {
          country = countryCode(await options.country(bag))
        } catch (error) {
          report(error)
        }
      }

      const referrer =
        input.referrer !== undefined
          ? input.referrer
          : readHeader(bag, "referer")
      // A request that came from a page of this very site is a click inside
      // it. A beacon says so itself, its own Referer being the page it is on.
      const entry =
        input.entry ??
        !(input.referrer === undefined && ownReferrer(referrer, host))
      const ref =
        cleanRef(input.ref) ||
        cleanRef(
          refParams.map((name) => query.get(name)).find((v) => v) ?? undefined,
        )

      const event: StatsEvent = {
        id: randomUUID(),
        ts: at.toISOString(),
        host,
        kind,
        path,
        visitor: visitorId({
          secret: options.hmacSecret,
          ip: clientIp(bag),
          at,
        }),
        device: deviceOf(ua),
        browser: browserOf(ua),
        os: osOf(ua),
      }
      // Unknown is said by leaving it out: an older center refused "".
      if (country) event.country = country
      if (named?.name) event.name = named.name
      if (named?.funnel) event.funnel = named.funnel
      if (named?.step) event.step = named.step
      if (kind === "pageview" && !entry) event.entry = false
      const journey = clip(input.journey, 64)
      if (JOURNEY_PATTERN.test(journey)) event.journey = journey
      const referrerHost = referrerHostOf(referrer, host)
      if (referrerHost && referrerHost.length <= MAX_HOST)
        event.referrerHost = referrerHost
      const utmSource = clip(
        input.utmSource ?? query.get("utm_source") ?? "",
        64,
      )
      const utmMedium = clip(
        input.utmMedium ?? query.get("utm_medium") ?? "",
        64,
      )
      const utmCampaign = clip(
        input.utmCampaign ?? query.get("utm_campaign") ?? "",
        64,
      )
      if (utmSource) event.utmSource = utmSource
      if (utmMedium) event.utmMedium = utmMedium
      if (utmCampaign) event.utmCampaign = utmCampaign
      if (ref) event.ref = ref
      const attrs = cleanAttrs(input.attrs)
      if (attrs) event.attrs = attrs
      enqueue(event)
    } catch (error) {
      report(error)
    }
  }

  return {
    enabled,
    funnels,
    events,
    pageview: (bag, input = {}) => record("pageview", bag, input),
    event: (bag, name, input = {}) => {
      if (!EVENT_NAME_PATTERN.test(name)) return Promise.resolve()
      return record("event", bag, { path: "/", ...input }, { name })
    },
    funnelStep: (bag, funnel, step, input = {}) => {
      if (!FUNNEL_KEY_PATTERN.test(funnel) || !EVENT_NAME_PATTERN.test(step))
        return Promise.resolve()
      return record(
        "event",
        bag,
        { path: "/", ...input },
        {
          name: step,
          funnel,
          step,
        },
      )
    },
    flush,
    async syncConfig() {
      if (!enabled) return { ok: false, error: "not configured" }
      try {
        const wired = funnels.map(wireFunnel)
        for (const { funnel, omitted } of wired)
          for (const key of omitted)
            report(
              new Error(
                `stats: filter "${key}" of funnel "${funnel.key}" was not declared: the center takes only \`include\` with one value`,
              ),
            )
        const body: StatsConfigRequest = {
          funnels: wired.map(({ funnel }) => funnel),
          ...(options.pages ? { pages: options.pages } : {}),
        }
        const res = await doFetch(`${centerUrl}/api/v1/stats/config`, {
          method: "PUT",
          headers: headers(),
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(10_000),
        })
        if (!res.ok) {
          const error = new Error(`stats: the center answered ${res.status}`)
          report(error)
          return { ok: false, status: res.status, error: error.message }
        }
        return { ok: true }
      } catch (error) {
        report(error)
        return {
          ok: false,
          error: error instanceof Error ? error.message : "failed",
        }
      }
    },
    allows(kind, funnelOrName, step) {
      if (kind === "event") return events.includes(funnelOrName)
      const def = funnels.find((f) => f.key === funnelOrName)
      return Boolean(def?.steps.some((s) => s.event === step))
    },
    tracked,
    visitorKey(bag) {
      const ip = clientIp(bag)
      return (
        visitorId({ secret: options.hmacSecret, ip, at: now() }) || ip || "anon"
      )
    },
    queued: () => queue.length,
  }
}
