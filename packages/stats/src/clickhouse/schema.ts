/** The retention of raw events, in months. Daily tables are kept for good. */
export const EVENT_RETENTION_MONTHS = 14

const IDENT = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

export function assertIdentifier(value: string, what: string): string {
  if (!IDENT.test(value))
    throw new Error(`${what} "${value}" is not a plain identifier`)
  return value
}

/**
 * The schema as forward-only versions, applied in order by `ensureSchema`.
 * Never edit a version that has shipped: add the next one.
 */
export function migrations(
  db: string,
): Array<{ version: number; statements: string[] }> {
  return [
    {
      version: 1,
      statements: [
        `CREATE TABLE IF NOT EXISTS ${db}.events
(
  ts DateTime64(3, 'UTC'),
  site LowCardinality(String),
  kind LowCardinality(String),
  name LowCardinality(String),
  path String,
  visitor String,
  journey String,
  funnel LowCardinality(String),
  step LowCardinality(String),
  source LowCardinality(String),
  referrer_host String,
  utm_source String,
  utm_medium String,
  utm_campaign String,
  ref String,
  country LowCardinality(String),
  device LowCardinality(String),
  browser LowCardinality(String),
  os LowCardinality(String),
  attrs Map(String, String),
  event_id String,
  inserted_at DateTime DEFAULT now()
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(ts)
ORDER BY (site, kind, ts)
TTL toDateTime(ts) + INTERVAL ${EVENT_RETENTION_MONTHS} MONTH`,
        `CREATE TABLE IF NOT EXISTS ${db}.daily_site
(
  site LowCardinality(String),
  day Date,
  visitors UInt64,
  pageviews UInt64,
  bounces UInt64,
  duration_sec UInt64,
  version UInt64
)
ENGINE = ReplacingMergeTree(version)
ORDER BY (site, day)`,
        `CREATE TABLE IF NOT EXISTS ${db}.daily_dim
(
  site LowCardinality(String),
  day Date,
  dim LowCardinality(String),
  key String,
  extra String DEFAULT '',
  visitors UInt64,
  pageviews UInt64,
  version UInt64
)
ENGINE = ReplacingMergeTree(version)
ORDER BY (site, day, dim, key)`,
        `CREATE TABLE IF NOT EXISTS ${db}.daily_funnel
(
  site LowCardinality(String),
  funnel LowCardinality(String),
  day Date,
  reached UInt8,
  source String,
  country LowCardinality(String),
  journeys UInt64,
  version UInt64
)
ENGINE = ReplacingMergeTree(version)
ORDER BY (site, funnel, day, reached, source, country)`,
      ],
    },
  ]
}

export const SCHEMA_VERSION_TABLE = (
  db: string,
) => `CREATE TABLE IF NOT EXISTS ${db}.schema_version
(
  version UInt32,
  applied_at DateTime DEFAULT now()
)
ENGINE = MergeTree
ORDER BY version`

/** The dimensions a day's rows can be kept by. */
export const DIMS = [
  "page",
  "source",
  "country",
  "device",
  "browser",
  "os",
  "ref",
  "utm_campaign",
] as const

export type Dim = (typeof DIMS)[number]

/** Keys kept per site, day and dimension: the rest are summed as `(other)`. */
export const TOP_KEYS = 1000
export const OTHER_KEY = "(other)"
