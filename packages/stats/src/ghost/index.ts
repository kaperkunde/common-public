import { createHmac } from "node:crypto"

import type { DateRange } from "../core/types"

export const GHOST_PIPES = [
  "api_kpis",
  "api_top_pages",
  "api_top_sources",
  "api_top_locations",
  "api_top_devices",
] as const

export type GhostPipe = (typeof GHOST_PIPES)[number]

/** The most a pipe's answer may be: a stats answer is a few hundred rows. */
export const MAX_ANSWER_BYTES = 2_000_000
/** The longest a token lives. Ghost's own last three hours; the stats API refuses more than a day. */
export const TOKEN_SECONDS = 3600

export type GhostStatsOptions = {
  /** The blog's address, such as `https://example.blog`. */
  baseUrl: string
  /** The blog's site uuid, which the token is fixed to. */
  siteUuid: string
  workspaceId: string
  /** The blog's own stats key (`gs1_…`). Never logged and never in an error. */
  key: string
  /** Make the request through this (a public-address fetch). Default the global `fetch`. */
  fetch?: typeof fetch
  now?: () => number
  timeoutMs?: number
}

export type GhostKpiDay = {
  date: string
  visits: number
  pageviews: number
  /** 0 to 1. */
  bounceRate: number
  avgSessionSec: number
}

export type GhostPage = { postUuid: string; pathname: string; visits: number }
export type GhostSource = { source: string; visits: number }
export type GhostLocation = { location: string; visits: number }
export type GhostDevice = { device: string; visits: number }

export class GhostStatsError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = "GhostStatsError"
  }
}

const b64 = (input: string | Buffer) => Buffer.from(input).toString("base64url")

/**
 * The token a blog's stats API takes: HS256 over the workspace, an expiry and
 * one scope per pipe, each fixed to the blog's site uuid, so the key reads
 * that one blog and nothing else.
 */
export function pipeToken(input: {
  key: string
  workspaceId: string
  siteUuid: string
  pipes?: readonly string[]
  nowSeconds: number
  lifetimeSeconds?: number
}): string {
  const header = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }))
  const payload = b64(
    JSON.stringify({
      workspace_id: input.workspaceId,
      name: "kaperkunde-stats",
      exp: input.nowSeconds + (input.lifetimeSeconds ?? TOKEN_SECONDS),
      scopes: (input.pipes ?? GHOST_PIPES).map((resource) => ({
        type: "PIPES:READ",
        resource,
        fixed_params: { site_uuid: input.siteUuid },
      })),
    }),
  )
  const signature = createHmac("sha256", input.key)
    .update(`${header}.${payload}`)
    .digest("base64url")
  return `${header}.${payload}.${signature}`
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

const text = (v: unknown) => (typeof v === "string" ? v : "")

function count(v: unknown, what: string): number {
  const n = typeof v === "string" ? Number(v) : v
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0)
    throw new GhostStatsError(`the stats answer has a bad ${what}`)
  return n
}

/** The rows of a Tinybird envelope, read against its shape. */
export function rowsOf(body: unknown): Record<string, unknown>[] {
  if (!isRecord(body) || !Array.isArray(body.data))
    throw new GhostStatsError("the stats answer is not a Tinybird envelope")
  return body.data.map((row) => {
    if (!isRecord(row))
      throw new GhostStatsError(
        "the stats answer has a row that is not an object",
      )
    return row
  })
}

export type GhostStats = {
  kpis(range: DateRange): Promise<GhostKpiDay[]>
  topPages(range: DateRange, options?: { limit?: number }): Promise<GhostPage[]>
  topSources(
    range: DateRange,
    options?: { limit?: number },
  ): Promise<GhostSource[]>
  topLocations(
    range: DateRange,
    options?: { limit?: number },
  ): Promise<GhostLocation[]>
  /** Empty on a blog that does not serve the device pipe yet. */
  topDevices(
    range: DateRange,
    options?: { limit?: number },
  ): Promise<GhostDevice[]>
}

export function ghostStats(options: GhostStatsOptions): GhostStats {
  const base = options.baseUrl.replace(/\/+$/, "")
  const doFetch = options.fetch ?? globalThis.fetch
  const now = options.now ?? Date.now
  let cached: { token: string; until: number } | undefined

  const token = () => {
    const seconds = Math.floor(now() / 1000)
    if (cached && cached.until > seconds) return cached.token
    const made = pipeToken({
      key: options.key,
      workspaceId: options.workspaceId,
      siteUuid: options.siteUuid,
      nowSeconds: seconds,
    })
    cached = { token: made, until: seconds + TOKEN_SECONDS - 300 }
    return made
  }

  async function pipe(
    name: GhostPipe,
    range: DateRange,
    limit?: number,
  ): Promise<Record<string, unknown>[]> {
    const url = new URL(`${base}/.ghost/stats/v0/pipes/${name}.json`)
    url.searchParams.set("site_uuid", options.siteUuid)
    url.searchParams.set("date_from", range.from)
    url.searchParams.set("date_to", range.to)
    url.searchParams.set("timezone", "UTC")
    if (limit) url.searchParams.set("limit", String(Math.min(limit, 500)))

    let res: Response
    try {
      res = await doFetch(url, {
        headers: {
          authorization: `Bearer ${token()}`,
          accept: "application/json",
        },
        redirect: "manual",
        signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
      })
    } catch (error) {
      throw new GhostStatsError(
        `${name}: ${error instanceof Error ? error.name : "request failed"}`,
      )
    }
    if (res.status >= 300 && res.status < 400)
      throw new GhostStatsError(`${name}: the blog redirected`, res.status)
    if (!res.ok)
      throw new GhostStatsError(
        `${name}: the blog answered ${res.status}`,
        res.status,
      )
    const length = Number(res.headers.get("content-length") ?? 0)
    if (length > MAX_ANSWER_BYTES)
      throw new GhostStatsError(`${name}: the answer is too large`)
    const raw = await res.text()
    if (raw.length > MAX_ANSWER_BYTES)
      throw new GhostStatsError(`${name}: the answer is too large`)
    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      throw new GhostStatsError(`${name}: the answer is not JSON`)
    }
    return rowsOf(body)
  }

  return {
    async kpis(range) {
      return (await pipe("api_kpis", range)).map((row) => ({
        date: text(row.date).slice(0, 10),
        visits: count(row.visits, "visits"),
        pageviews: count(row.pageviews, "pageviews"),
        bounceRate: count(row.bounce_rate ?? 0, "bounce rate"),
        avgSessionSec: count(row.avg_session_sec ?? 0, "session time"),
      }))
    },
    async topPages(range, { limit = 500 } = {}) {
      return (await pipe("api_top_pages", range, limit)).map((row) => ({
        postUuid: text(row.post_uuid),
        pathname: text(row.pathname),
        visits: count(row.visits, "visits"),
      }))
    },
    async topSources(range, { limit = 500 } = {}) {
      return (await pipe("api_top_sources", range, limit)).map((row) => ({
        source: text(row.source),
        visits: count(row.visits, "visits"),
      }))
    },
    async topLocations(range, { limit = 500 } = {}) {
      return (await pipe("api_top_locations", range, limit)).map((row) => ({
        location: text(row.location),
        visits: count(row.visits, "visits"),
      }))
    },
    async topDevices(range, { limit = 50 } = {}) {
      return (await pipe("api_top_devices", range, limit)).map((row) => ({
        device: text(row.device),
        visits: count(row.visits, "visits"),
      }))
    },
  }
}
