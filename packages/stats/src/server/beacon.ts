import type { IncomingMessage, ServerResponse } from "node:http"

import { EVENT_NAME_PATTERN } from "../core/types"
import { toHeaders, type HeaderBag } from "./headers"
import type { Stats, TrackInput } from "./stats"

/** The most a beacon body may be. */
export const MAX_BEACON_BYTES = 4096

export type BeaconOptions = {
  /** Requests a visitor may send a minute. Default 60. */
  limit?: number
  /** Replaces the in-memory limiter: true lets the request through. */
  rateLimit?: (key: string) => boolean | Promise<boolean>
}

/** What `StatsBeacon`, `trackStep` and `track` send. */
export type BeaconBody = {
  t?: "pageview" | "step" | "event"
  path?: string
  referrer?: string
  utmSource?: string
  utmMedium?: string
  utmCampaign?: string
  ref?: string
  journey?: string
  /** False for a page view inside the visit: not a source. */
  entry?: boolean
  funnel?: string
  step?: string
  name?: string
  attrs?: Record<string, string>
}

/** A fixed window per key, in memory: enough for one process, replaceable. */
export function memoryRateLimit(limit: number, windowMs = 60_000) {
  const windows = new Map<string, { start: number; count: number }>()
  return (key: string): boolean => {
    const now = Date.now()
    if (windows.size > 10_000) {
      for (const [k, w] of windows)
        if (now - w.start >= windowMs) windows.delete(k)
      if (windows.size > 10_000) windows.clear()
    }
    const current = windows.get(key)
    if (!current || now - current.start >= windowMs) {
      windows.set(key, { start: now, count: 1 })
      return true
    }
    current.count += 1
    return current.count <= limit
  }
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : ""
}

function parse(raw: string): BeaconBody | null {
  if (!raw || raw.length > MAX_BEACON_BYTES) return null
  try {
    const body: unknown = JSON.parse(raw)
    return body && typeof body === "object" && !Array.isArray(body)
      ? (body as BeaconBody)
      : null
  } catch {
    return null
  }
}

/** Records what a beacon body says, if it is something this app declared. Never throws. */
async function handleBody(
  stats: Stats,
  headers: HeaderBag,
  raw: string,
  check: (key: string) => boolean | Promise<boolean>,
): Promise<void> {
  try {
    if (!stats.enabled) return
    const body = parse(raw)
    if (!body) return
    if (!(await check(stats.visitorKey(headers)))) return

    const input: TrackInput = {
      path: text(body.path, 512),
      // The browser's own first external referrer: the request's Referer is this very site.
      referrer: text(body.referrer, 512),
      utmSource: text(body.utmSource, 64),
      utmMedium: text(body.utmMedium, 64),
      utmCampaign: text(body.utmCampaign, 64),
      ref: text(body.ref, 64),
      journey: text(body.journey, 64),
      entry: body.entry === false ? false : true,
      attrs:
        body.attrs &&
        typeof body.attrs === "object" &&
        !Array.isArray(body.attrs)
          ? Object.fromEntries(
              Object.entries(body.attrs)
                .filter(([, v]) => typeof v === "string")
                .slice(0, 8)
                .map(([k, v]) => [k, text(v, 200)]),
            )
          : undefined,
    }
    if (body.t === "pageview") {
      await stats.pageview(headers, input)
    } else if (body.t === "step") {
      const funnel = text(body.funnel, 64)
      const step = text(body.step, 64)
      if (stats.allows("step", funnel, step))
        await stats.funnelStep(headers, funnel, step, input)
    } else if (body.t === "event") {
      const name = text(body.name, 64)
      if (EVENT_NAME_PATTERN.test(name) && stats.allows("event", name))
        await stats.event(headers, name, input)
    }
  } catch {
    // A beacon never fails its page.
  }
}

function limiter(options: BeaconOptions) {
  return options.rateLimit ?? memoryRateLimit(options.limit ?? 60)
}

/**
 * A fetch handler for the beacon (`app/api/stats/route.ts`: `export const POST =
 * beaconHandler(stats)`). The body is at most 4 KB of JSON; only declared
 * funnel steps and event names are recorded; the answer is always 204.
 */
export function beaconHandler(
  stats: Stats,
  options: BeaconOptions = {},
): (request: Request) => Promise<Response> {
  const check = limiter(options)
  return async (request) => {
    try {
      const length = Number(request.headers.get("content-length") ?? 0)
      if (length <= MAX_BEACON_BYTES) {
        const raw = await request.text()
        await handleBody(stats, request.headers, raw, check)
      }
    } catch {
      // see handleBody
    }
    return new Response(null, { status: 204 })
  }
}

async function readNodeBody(req: IncomingMessage): Promise<string> {
  const parsed = (req as IncomingMessage & { body?: unknown }).body
  // The pages router may have parsed it already.
  if (typeof parsed === "string") return parsed
  if (parsed && typeof parsed === "object") return JSON.stringify(parsed)
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string)
    size += buf.length
    if (size > MAX_BEACON_BYTES) return ""
    chunks.push(buf)
  }
  return Buffer.concat(chunks).toString("utf8")
}

/** The same for Node's `(req, res)` (`pages/api/stats.ts`). Set `export const config = { api: { bodyParser: false } }` to read the raw body, or leave it: a parsed one is used as it is. */
export function nodeBeaconHandler(
  stats: Stats,
  options: BeaconOptions = {},
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const check = limiter(options)
  return async (req, res) => {
    try {
      const raw = await readNodeBody(req)
      await handleBody(stats, toHeaders(req.headers), raw, check)
    } catch {
      // see handleBody
    }
    res.statusCode = 204
    res.end()
  }
}
