/** What a tracked request is: a page view, or anything else named. */
export type StatsKind = "pageview" | "event"

export type StatsDevice = "desktop" | "mobile" | "tablet"

/** Why the center did not keep an event. */
export type StatsDropReason =
  "unknown_host" | "invalid" | "too_old" | "duplicate" | "disabled"

export const STATS_DROP_REASONS: readonly StatsDropReason[] = [
  "unknown_host",
  "invalid",
  "too_old",
  "duplicate",
  "disabled",
]

/**
 * One recorded visit or event, as an app posts it to the Token Center. The raw
 * IP address and the user agent never leave the app: `visitor`, `country`,
 * `device`, `browser` and `os` are derived first, and no user id exists here.
 */
export type StatsEvent = {
  /** Dedupe key (a uuid). Resending the same id is a `duplicate`, not a second row. */
  id?: string
  /** ISO time. The center stamps arrival when absent. */
  ts?: string
  /** The host the visit was on, lower case, no port. */
  host: string
  kind: StatsKind
  /** `[a-z0-9_.-]{1,64}`: a custom event, or a funnel step's name. */
  name?: string
  /** The page, at most 512 characters, no query string. */
  path: string
  /** A pseudonym that changes every UTC day: at most 32 hex characters, or "". */
  visitor: string
  /** One tab session's id (a uuid): every step of a funnel carries it. */
  journey?: string
  /**
   * Whether this page view began the visit. `false` for a click inside the
   * site, which is not a source of anything. Absent means true.
   */
  entry?: boolean
  funnel?: string
  step?: string
  referrerHost?: string
  utmSource?: string
  utmMedium?: string
  utmCampaign?: string
  /** An invite or referral code a link carried, at most 64 characters. */
  ref?: string
  /** ISO 3166-1 alpha-2, or "". */
  country?: string
  device?: StatsDevice
  browser?: string
  os?: string
  /** At most five short strings, such as `user_type`. */
  attrs?: Record<string, string>
}

export type StatsEventsRequest = { events: StatsEvent[] }

export type StatsEventsResponse = {
  accepted: number
  dropped: number
  reasons: Record<StatsDropReason, number>
}

/** One step of a funnel: the event name an app sends, and the words the chart shows. */
export type FunnelStepDefinition = { event: string; label: string }

/**
 * A rule that keeps a journey out of a funnel's counts. A journey that never
 * said what the attribute was stays in: it has not identified itself yet, and
 * dropping it would hide the first drop-off.
 */
export type FunnelFilter = {
  key: string
  label: string
  /** The attribute it reads. */
  attr: string
  /** Journeys whose attribute is one of these are left out. */
  exclude?: string[]
  /** If given, journeys that said something else are left out. */
  include?: string[]
}

export type FunnelDefinition = {
  /** `[a-z0-9_.-]{1,64}`; never renamed once recorded. */
  key: string
  name: string
  steps: FunnelStepDefinition[]
  /** Attributes the funnel can be grouped by, besides source and country. */
  breakdowns?: string[]
  filters?: FunnelFilter[]
}

/** Which of a site's pages are its home and its lead pages, and which are never recorded. */
export type StatsPages = { home: string[]; lead: string[]; ignore: string[] }

export type StatsConfigRequest = {
  funnels: FunnelDefinition[]
  pages?: StatsPages
}

export type StatsConfigView = {
  funnels: FunnelDefinition[]
  pages: StatsPages
}

/** A funnel's counts per furthest step reached, as stored: one row per group. */
export type FunnelRow = {
  /** 1-based index of the furthest step the journey reached (0 = none). */
  reached: number
  source: string
  country: string
  attrs: Record<string, string>
  /** How many journeys the row stands for. */
  count: number
}

export type FunnelSegment = { label: string; count: number }

export type FunnelStep = {
  /** The step's event name: stable, where `label` is display text. */
  key: string
  label: string
  count: number
  /** Share of the first step, 0 to 100. */
  pct: number
  /** Share of the previous step that made it this far, 0 to 100. */
  stepPct: number
  /** Journeys lost between the previous step and this one. */
  dropped: number
  /** What `segments` split the step by. */
  dimension?: string
  /** Sums to `count`: an "unknown" group absorbs the remainder. */
  segments?: FunnelSegment[]
}

export type DateRange = { from: string; to: string }

export const EVENT_NAME_PATTERN = /^[a-z0-9_.-]{1,64}$/
export const MAX_PATH = 512
export const MAX_REF = 64
export const MAX_ATTRS = 5
export const MAX_VALUE = 200
export const RETENTION_MONTHS = 14
export const MAX_BATCH_EVENTS = 500
