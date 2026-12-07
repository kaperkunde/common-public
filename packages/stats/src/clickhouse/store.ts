import { buildFunnel } from "../core/funnel"
import type {
  DateRange,
  FunnelDefinition,
  FunnelRow,
  FunnelStep,
} from "../core/types"
import {
  OTHER_KEY,
  DIMS,
  TOP_KEYS,
  SCHEMA_VERSION_TABLE,
  assertIdentifier,
  migrations,
  type Dim,
} from "./schema"
import { addDays, assertDay, bucketStarts, isoDay, type Bucket } from "./days"
import { rowFromEvent, type EventRow } from "./rows"
import type { StatsEvent } from "../core/types"

/** The part of `@clickhouse/client` the store uses: a fake can stand in for it. */
export type ClickHouseLike = {
  command(params: {
    query: string
    query_params?: Record<string, unknown>
    clickhouse_settings?: Record<string, unknown>
  }): Promise<unknown>
  query(params: {
    query: string
    query_params?: Record<string, unknown>
    format: "JSONEachRow"
  }): Promise<{ json<T = unknown>(): Promise<T[]> }>
  insert(params: {
    table: string
    values: unknown[]
    format: "JSONEachRow"
    clickhouse_settings?: Record<string, unknown>
  }): Promise<unknown>
  close(): Promise<void>
}

export type StatsStoreOptions = {
  url: string
  username?: string
  password?: string
  /** Default `kk_stats`. */
  database?: string
  /** A client to use instead of making one from `@clickhouse/client`. */
  client?: ClickHouseLike
  now?: () => Date
}

export type SiteFilter = string | string[] | undefined

export type Summary = {
  visitors: number
  pageviews: number
  /** Bounced visitor-days over visitor-days, 0 to 1. */
  bounceRate: number
  avgDurationSec: number
}

export type SeriesPoint = {
  bucket: string
  visitors: number
  pageviews: number
}

export type TopRow = {
  key: string
  /** What the key carries along: a blog post's id for a page. */
  extra: string
  visitors: number
  pageviews: number
}

export type DailySummaryInput = {
  visitors: number
  pageviews: number
  bounces: number
  durationSec: number
}

export type DailyDimInput = {
  dim: Dim
  key: string
  extra?: string
  visitors: number
  pageviews: number
}

export type StatsHealth = {
  ok: boolean
  schemaVersion: number | null
  /** When the last rollup wrote, from the newest `version`. */
  lastRollupAt: Date | null
  /** Events written today, UTC. */
  eventsToday: number
  error?: string
}

export type RollupFunnel = { site: string; funnel: FunnelDefinition }

export type StatsStore = {
  /** Creates the database and applies the schema's versions. Idempotent. */
  ensureSchema(): Promise<{ version: number; applied: number[] }>
  /** Inserts wire events of one site (`async_insert`, waited on). Returns how many. */
  insert(site: string, events: StatsEvent[], receivedAt?: Date): Promise<number>
  insertRows(rows: EventRow[]): Promise<number>
  /** Rewrites today and yesterday of the daily tables, and recent funnels, from the events. */
  rollup(options?: {
    days?: number
    funnelDays?: number
    funnels?: RollupFunnel[]
  }): Promise<{ from: string; to: string; version: number }>
  /** Writes a day's numbers that arrive already counted (a Ghost blog's). */
  writeDaily(input: {
    site: string
    day: string
    summary?: DailySummaryInput
    dims?: DailyDimInput[]
  }): Promise<void>
  summary(input: { site?: SiteFilter } & DateRange): Promise<Summary>
  series(
    input: { site?: SiteFilter; bucket?: Bucket } & DateRange,
  ): Promise<SeriesPoint[]>
  seriesBySite(
    input: { sites: string[]; bucket?: Bucket } & DateRange,
  ): Promise<Record<string, SeriesPoint[]>>
  sitesSummary(
    input: { sites?: string[] } & DateRange,
  ): Promise<Array<{ site: string } & Summary>>
  top(
    input: {
      site?: SiteFilter
      dim: Dim
      limit?: number
      /** Page patterns (`/features`, `/blog/*`): only these pages. */
      leadPatterns?: string[]
    } & DateRange,
  ): Promise<TopRow[]>
  funnel(
    input: {
      site: string
      funnel: FunnelDefinition
      groupBy?: string
      filters?: string[]
    } & DateRange,
  ): Promise<FunnelStep[]>
  /** Journeys grouped by how far they got, before `buildFunnel`. */
  funnelRows(
    input: { site: string; funnel: FunnelDefinition } & DateRange,
  ): Promise<FunnelRow[]>
  /** Blanks referral codes in the events and drops them from the daily rows. */
  forgetRefs(codes: string[], options?: { wait?: boolean }): Promise<void>
  health(): Promise<StatsHealth>
  close(): Promise<void>
}

const num = (value: unknown) => Number(value ?? 0) || 0

function sitesOf(site: SiteFilter, column = "site") {
  const list = Array.isArray(site) ? site : site ? [site] : []
  return list.length
    ? {
        sql: ` AND ${column} IN {sites:Array(String)}`,
        params: { sites: list },
      }
    : { sql: "", params: {} }
}

function rangeOf(range: DateRange) {
  assertDay(range.from, "from")
  assertDay(range.to, "to")
  return { from: range.from, to: range.to }
}

const BUCKET_SQL: Record<Bucket, string> = {
  day: "day",
  week: "toStartOfWeek(day, 1)",
  month: "toStartOfMonth(day)",
}

const KEY_SQL: Record<Dim, string> = {
  page: "path",
  source: "source",
  country: "if(country = '', 'unknown', country)",
  device: "if(device = '', 'unknown', device)",
  browser: "if(browser = '', 'unknown', browser)",
  os: "if(os = '', 'unknown', os)",
  ref: "ref",
  utm_campaign: "utm_campaign",
}

const WHERE_SQL: Partial<Record<Dim, string>> = {
  // A click inside the site is no source: only page views that began a visit.
  source: " AND source != ''",
  ref: " AND ref != ''",
  utm_campaign: " AND utm_campaign != ''",
}

const VISITORS =
  "countDistinctIf(visitor, visitor != '') + countIf(visitor = '')"

function summaryOf(row: Record<string, unknown> | undefined): Summary {
  const visitors = num(row?.visitors)
  return {
    visitors,
    pageviews: num(row?.pageviews),
    bounceRate: visitors > 0 ? num(row?.bounces) / visitors : 0,
    avgDurationSec: visitors > 0 ? num(row?.duration_sec) / visitors : 0,
  }
}

/** `/features` is exact, `/blog/*` a prefix, as `matchPage` has it, in SQL. */
function patternSql(patterns: string[]) {
  const params: Record<string, string> = {}
  const parts = patterns.map((pattern, i) => {
    if (pattern.endsWith("/*")) {
      const base = pattern.slice(0, -2) || ""
      params[`pe${i}`] = base || "/"
      params[`pp${i}`] = `${base}/`
      return `(key = {pe${i}:String} OR startsWith(key, {pp${i}:String}))`
    }
    params[`pe${i}`] = pattern
    return `key = {pe${i}:String}`
  })
  return { sql: parts.length ? ` AND (${parts.join(" OR ")})` : "", params }
}

export async function createClient(
  options: StatsStoreOptions,
): Promise<ClickHouseLike> {
  if (options.client) return options.client
  const mod = await import("@clickhouse/client")
  return mod.createClient({
    url: options.url,
    username: options.username ?? "default",
    password: options.password ?? "",
    // Statistics must never hold a request open for long.
    request_timeout: 30_000,
  }) as unknown as ClickHouseLike
}

export function createStatsStore(options: StatsStoreOptions): StatsStore {
  const db = assertIdentifier(options.database ?? "kk_stats", "database")
  const now = options.now ?? (() => new Date())
  let clientPromise: Promise<ClickHouseLike> | undefined
  const client = () => (clientPromise ??= createClient(options))

  const q = async <T = Record<string, unknown>>(
    query: string,
    query_params: Record<string, unknown> = {},
  ): Promise<T[]> => {
    const rs = await (
      await client()
    ).query({ query, query_params, format: "JSONEachRow" })
    return rs.json<T>()
  }
  const cmd = async (
    query: string,
    query_params: Record<string, unknown> = {},
    clickhouse_settings?: Record<string, unknown>,
  ) => {
    await (await client()).command({ query, query_params, clickhouse_settings })
  }

  const nextVersion = (() => {
    let last = 0
    return () => {
      last = Math.max(last + 1, now().getTime())
      return last
    }
  })()

  async function insertRows(rows: EventRow[]): Promise<number> {
    if (rows.length === 0) return 0
    await (
      await client()
    ).insert({
      table: `${db}.events`,
      values: rows,
      format: "JSONEachRow",
      clickhouse_settings: {
        async_insert: 1,
        wait_for_async_insert: 1,
        date_time_input_format: "best_effort",
      },
    })
    return rows.length
  }

  async function funnelRows({
    site,
    funnel,
    ...range
  }: { site: string; funnel: FunnelDefinition } & DateRange): Promise<
    FunnelRow[]
  > {
    const r = rangeOf(range)
    const today = isoDay(now())
    // Raw events are kept 14 months; a day a little inside that is always whole.
    const rawFrom = [r.from, addDays(today, -390)].sort().at(-1)!
    const rows: FunnelRow[] = []

    if (rawFrom <= r.to) {
      const attrKeys = [
        ...new Set([
          ...(funnel.breakdowns ?? []),
          ...(funnel.filters ?? []).map((f) => f.attr),
        ]),
      ].slice(0, 8)
      const params: Record<string, unknown> = {
        site,
        funnel: funnel.key,
        steps: funnel.steps.map((s) => s.event),
        from: rawFrom,
        to: r.to,
      }
      attrKeys.forEach((key, i) => (params[`k${i}`] = key))
      const attrSelect = attrKeys
        .map(
          (_k, i) =>
            `argMaxIf(attrs[{k${i}:String}], ts, attrs[{k${i}:String}] != '') AS a${i}`,
        )
        .join(",\n    ")
      const attrNames = attrKeys.map((_k, i) => `a${i}`)
      const result = await q<Record<string, string>>(
        `SELECT reached, src AS source, cty AS country${attrNames.map((n) => `, ${n}`).join("")}, count() AS n
FROM (
SELECT
  max(if(funnel = {funnel:String}, indexOf({steps:Array(String)}, step), 0)) AS reached,
  argMinIf(source, ts, source != '') AS src,
  argMinIf(country, ts, country != '') AS cty${attrSelect ? ",\n    " + attrSelect : ""}
FROM ${db}.events
WHERE site = {site:String} AND (visitor != '' OR journey != '')
  AND toDate(ts, 'UTC') BETWEEN {from:Date} AND {to:Date}
GROUP BY if(visitor != '', visitor, journey)
HAVING reached > 0
)
GROUP BY reached, src, cty${attrNames.map((n) => `, ${n}`).join("")}
ORDER BY n DESC
LIMIT 5000`,
        params,
      )
      for (const row of result) {
        const attrs: Record<string, string> = {}
        attrKeys.forEach((key, i) => {
          const value = row[`a${i}`]
          if (value) attrs[key] = value
        })
        rows.push({
          reached: num(row.reached),
          source: row.source ?? "",
          country: row.country ?? "",
          attrs,
          count: num(row.n),
        })
      }
    }

    const olderTo = addDays(rawFrom, -1)
    if (r.from <= olderTo) {
      const old = await q<{
        reached: number
        source: string
        country: string
        n: string
      }>(
        `SELECT reached, source, country, sum(journeys) AS n
FROM ${db}.daily_funnel FINAL
WHERE site = {site:String} AND funnel = {funnel:String} AND day BETWEEN {from:Date} AND {to:Date}
GROUP BY reached, source, country`,
        {
          site,
          funnel: funnel.key,
          from: r.from,
          to: [olderTo, r.to].sort()[0],
        },
      )
      for (const row of old)
        rows.push({
          reached: num(row.reached),
          source: row.source,
          country: row.country,
          attrs: {},
          count: num(row.n),
        })
    }
    return rows
  }

  return {
    async ensureSchema() {
      // The database cannot be named on the connection before it exists, so
      // every name in every statement is qualified.
      await cmd(`CREATE DATABASE IF NOT EXISTS ${db}`)
      await cmd(SCHEMA_VERSION_TABLE(db))
      const [current] = await q<{ v: string | number }>(
        `SELECT max(version) AS v FROM ${db}.schema_version`,
      )
      const have = num(current?.v)
      const applied: number[] = []
      for (const step of migrations(db)) {
        if (step.version <= have) continue
        for (const statement of step.statements) await cmd(statement)
        await cmd(
          `INSERT INTO ${db}.schema_version (version) VALUES ({version:UInt32})`,
          { version: step.version },
        )
        applied.push(step.version)
      }
      const last = migrations(db).at(-1)?.version ?? 0
      return { version: Math.max(have, last), applied }
    },

    async insert(site, events, receivedAt = now()) {
      return insertRows(events.map((e) => rowFromEvent(site, e, receivedAt)))
    },
    insertRows,

    async rollup({ days = 2, funnelDays = 7, funnels = [] } = {}) {
      const to = isoDay(now())
      const from = addDays(to, -(Math.max(days, 1) - 1))
      const version = nextVersion()
      const params = { from, to, version }

      await cmd(
        `INSERT INTO ${db}.daily_site (site, day, visitors, pageviews, bounces, duration_sec, version)
SELECT site, day, count() AS visitors, sum(pv) AS pageviews, countIf(pv = 1) AS bounces, sum(dur) AS duration_sec, {version:UInt64}
FROM (
  SELECT site, toDate(ts, 'UTC') AS day, visitor, count() AS pv, dateDiff('second', min(ts), max(ts)) AS dur
  FROM ${db}.events
  WHERE kind = 'pageview' AND visitor != '' AND toDate(ts, 'UTC') BETWEEN {from:Date} AND {to:Date}
  GROUP BY site, day, visitor
  UNION ALL
  SELECT site, toDate(ts, 'UTC') AS day, '' AS visitor_id, 1 AS pv, 0 AS dur
  FROM ${db}.events
  WHERE kind = 'pageview' AND visitor = '' AND toDate(ts, 'UTC') BETWEEN {from:Date} AND {to:Date}
)
GROUP BY site, day`,
        params,
      )

      const perDim = DIMS.map(
        (
          dim,
        ) => `SELECT site, toDate(ts, 'UTC') AS day, '${dim}' AS dim, ${KEY_SQL[dim]} AS key,
  ${VISITORS} AS visitors, count() AS pageviews
FROM ${db}.events
WHERE kind = 'pageview' AND toDate(ts, 'UTC') BETWEEN {from:Date} AND {to:Date}${WHERE_SQL[dim] ?? ""}
GROUP BY site, day, key`,
      ).join("\nUNION ALL\n")
      await cmd(
        `INSERT INTO ${db}.daily_dim (site, day, dim, key, extra, visitors, pageviews, version)
SELECT site, day, dim, if(rn <= {top:UInt32}, key, '${OTHER_KEY}') AS k, '' AS extra, sum(visitors), sum(pageviews), {version:UInt64}
FROM (
  SELECT site, day, dim, key, visitors, pageviews,
    row_number() OVER (PARTITION BY site, day, dim ORDER BY visitors DESC, pageviews DESC, key) AS rn
  FROM (${perDim})
)
GROUP BY site, day, dim, k`,
        { ...params, top: TOP_KEYS },
      )

      const funnelFrom = addDays(to, -(Math.max(funnelDays, 1) - 1))
      for (const { site, funnel } of funnels) {
        await cmd(
          `INSERT INTO ${db}.daily_funnel (site, funnel, day, reached, source, country, journeys, version)
SELECT {site:String}, {funnel:String}, day, reached, src, cty, count(), {version:UInt64}
FROM (
  SELECT
    toDate(min(ts), 'UTC') AS day,
    max(if(funnel = {funnel:String}, indexOf({steps:Array(String)}, step), 0)) AS reached,
    argMinIf(source, ts, source != '') AS src,
    argMinIf(country, ts, country != '') AS cty
  FROM ${db}.events
  WHERE site = {site:String} AND (visitor != '' OR journey != '')
    AND toDate(ts, 'UTC') BETWEEN {funnelFrom:Date} AND {to:Date}
  GROUP BY if(visitor != '', visitor, journey)
  HAVING reached > 0
)
GROUP BY day, reached, src, cty`,
          {
            site,
            funnel: funnel.key,
            steps: funnel.steps.map((s) => s.event),
            funnelFrom,
            to,
            version,
          },
        )
      }
      return { from, to, version }
    },

    async writeDaily({ site, day, summary, dims = [] }) {
      assertDay(day)
      const version = nextVersion()
      const c = await client()
      if (summary) {
        await c.insert({
          table: `${db}.daily_site`,
          format: "JSONEachRow",
          values: [
            {
              site,
              day,
              visitors: Math.round(summary.visitors),
              pageviews: Math.round(summary.pageviews),
              bounces: Math.round(summary.bounces),
              duration_sec: Math.round(summary.durationSec),
              version,
            },
          ],
        })
      }
      if (dims.length) {
        await c.insert({
          table: `${db}.daily_dim`,
          format: "JSONEachRow",
          values: dims.map((d) => ({
            site,
            day,
            dim: d.dim,
            key: d.key.slice(0, 512),
            extra: d.extra ?? "",
            visitors: Math.round(d.visitors),
            pageviews: Math.round(d.pageviews),
            version,
          })),
        })
      }
    },

    async summary({ site, ...range }) {
      const s = sitesOf(site)
      const [row] = await q(
        `SELECT sum(visitors) AS visitors, sum(pageviews) AS pageviews, sum(bounces) AS bounces, sum(duration_sec) AS duration_sec
FROM ${db}.daily_site FINAL WHERE day BETWEEN {from:Date} AND {to:Date}${s.sql}`,
        { ...rangeOf(range), ...s.params },
      )
      return summaryOf(row)
    },

    async series({ site, bucket = "day", ...range }) {
      const s = sitesOf(site)
      const r = rangeOf(range)
      const rows = await q<{
        bucket: string
        visitors: string
        pageviews: string
      }>(
        `SELECT toString(${BUCKET_SQL[bucket]}) AS bucket, sum(visitors) AS visitors, sum(pageviews) AS pageviews
FROM ${db}.daily_site FINAL WHERE day BETWEEN {from:Date} AND {to:Date}${s.sql}
GROUP BY bucket ORDER BY bucket`,
        { ...r, ...s.params },
      )
      const byBucket = new Map(rows.map((x) => [x.bucket.slice(0, 10), x]))
      return bucketStarts(r, bucket).map((start) => ({
        bucket: start,
        visitors: num(byBucket.get(start)?.visitors),
        pageviews: num(byBucket.get(start)?.pageviews),
      }))
    },

    async seriesBySite({ sites, bucket = "day", ...range }) {
      const r = rangeOf(range)
      const out: Record<string, SeriesPoint[]> = {}
      if (sites.length === 0) return out
      const rows = await q<{
        site: string
        bucket: string
        visitors: string
        pageviews: string
      }>(
        `SELECT site, toString(${BUCKET_SQL[bucket]}) AS bucket, sum(visitors) AS visitors, sum(pageviews) AS pageviews
FROM ${db}.daily_site FINAL WHERE day BETWEEN {from:Date} AND {to:Date} AND site IN {sites:Array(String)}
GROUP BY site, bucket`,
        { ...r, sites },
      )
      const starts = bucketStarts(r, bucket)
      for (const site of sites) {
        const mine = new Map(
          rows
            .filter((x) => x.site === site)
            .map((x) => [x.bucket.slice(0, 10), x]),
        )
        out[site] = starts.map((start) => ({
          bucket: start,
          visitors: num(mine.get(start)?.visitors),
          pageviews: num(mine.get(start)?.pageviews),
        }))
      }
      return out
    },

    async sitesSummary({ sites, ...range }) {
      const s = sitesOf(sites)
      const rows = await q<Record<string, unknown> & { site: string }>(
        `SELECT site, sum(visitors) AS visitors, sum(pageviews) AS pageviews, sum(bounces) AS bounces, sum(duration_sec) AS duration_sec
FROM ${db}.daily_site FINAL WHERE day BETWEEN {from:Date} AND {to:Date}${s.sql}
GROUP BY site ORDER BY visitors DESC, site`,
        { ...rangeOf(range), ...s.params },
      )
      return rows.map((row) => ({ site: row.site, ...summaryOf(row) }))
    },

    async top({ site, dim, limit = 10, leadPatterns, ...range }) {
      if (!(DIMS as readonly string[]).includes(dim))
        throw new Error(`unknown dimension "${dim}"`)
      const s = sitesOf(site)
      const lead =
        dim === "page" && leadPatterns?.length
          ? patternSql(leadPatterns)
          : { sql: "", params: {} }
      const rows = await q(
        `SELECT key, anyIf(extra, extra != '') AS extra, sum(visitors) AS visitors, sum(pageviews) AS pageviews
FROM ${db}.daily_dim FINAL
WHERE day BETWEEN {from:Date} AND {to:Date} AND dim = {dim:String}${s.sql}${lead.sql}
GROUP BY key
ORDER BY key = '${OTHER_KEY}', visitors DESC, pageviews DESC, key
LIMIT {limit:UInt32}`,
        {
          ...rangeOf(range),
          ...s.params,
          ...lead.params,
          dim,
          limit: Math.min(Math.max(Math.floor(limit), 1), 2000),
        },
      )
      return rows.map((r) => ({
        key: String(r.key),
        extra: String(r.extra ?? ""),
        visitors: num(r.visitors),
        pageviews: num(r.pageviews),
      }))
    },

    funnelRows,

    async funnel({ site, funnel, groupBy, filters, ...range }) {
      const rows = await funnelRows({ site, funnel, ...range })
      return buildFunnel(rows, funnel, { groupBy, filters })
    },

    async forgetRefs(codes, { wait = false } = {}) {
      const lowered = [
        ...new Set(codes.map((c) => c.trim().toLowerCase()).filter(Boolean)),
      ]
      if (lowered.length === 0) return
      const settings = wait ? { mutations_sync: 1 } : undefined
      await cmd(
        `ALTER TABLE ${db}.events UPDATE ref = '' WHERE lower(ref) IN {codes:Array(String)}`,
        { codes: lowered },
        settings,
      )
      await cmd(
        `ALTER TABLE ${db}.daily_dim DELETE WHERE dim = 'ref' AND lower(key) IN {codes:Array(String)}`,
        { codes: lowered },
        settings,
      )
    },

    async health() {
      try {
        const [v] = await q<{ v: string }>(
          `SELECT max(version) AS v FROM ${db}.schema_version`,
        )
        const [r] = await q<{ v: string }>(
          `SELECT max(version) AS v FROM ${db}.daily_site`,
        )
        const [e] = await q<{ n: string }>(
          `SELECT count() AS n FROM ${db}.events WHERE ts >= toDateTime({day:String}, 'UTC')`,
          { day: `${isoDay(now())} 00:00:00` },
        )
        const last = num(r?.v)
        return {
          ok: true,
          schemaVersion: num(v?.v),
          lastRollupAt: last > 0 ? new Date(last) : null,
          eventsToday: num(e?.n),
        }
      } catch (error) {
        return {
          ok: false,
          schemaVersion: null,
          lastRollupAt: null,
          eventsToday: 0,
          error:
            error instanceof Error
              ? error.message.slice(0, 200)
              : "unreachable",
        }
      }
    },

    async close() {
      if (clientPromise) await (await clientPromise).close()
    },
  }
}
