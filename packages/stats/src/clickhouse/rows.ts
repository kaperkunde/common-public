import { sourceOf } from "../core/source"
import type { StatsEvent } from "../core/types"
import { RETENTION_MONTHS } from "../core/types"

/** One row of `events`, as ClickHouse takes it. */
export type EventRow = {
  ts: string
  site: string
  kind: string
  name: string
  path: string
  visitor: string
  journey: string
  funnel: string
  step: string
  source: string
  referrer_host: string
  utm_source: string
  utm_medium: string
  utm_campaign: string
  ref: string
  country: string
  device: string
  browser: string
  os: string
  attrs: Record<string, string>
  event_id: string
}

/** ClickHouse's DateTime64 text: `2026-12-05 10:00:00.123`. */
export function chTime(date: Date): string {
  return date.toISOString().replace("T", " ").replace("Z", "")
}

/**
 * Maps a wire event to a row for `site`. The source is worked out here: a
 * page view with no referrer and no tag is "direct", an event with none says
 * nothing (so a journey takes its source from whichever of its events knew).
 */
export function rowFromEvent(
  site: string,
  event: StatsEvent,
  receivedAt: Date = new Date(),
): EventRow {
  const hasOrigin = Boolean(event.utmSource || event.referrerHost)
  return {
    ts: chTime(new Date(event.ts ?? receivedAt)),
    site,
    kind: event.kind,
    name: event.name ?? "",
    path: event.path,
    visitor: event.visitor ?? "",
    journey: event.journey ?? "",
    funnel: event.funnel ?? "",
    step: event.step ?? "",
    source:
      event.kind === "pageview" && event.entry === false
        ? ""
        : event.kind === "pageview" || hasOrigin
          ? sourceOf({
              utmSource: event.utmSource,
              referrerHost: event.referrerHost,
            })
          : "",
    referrer_host: event.referrerHost ?? "",
    utm_source: event.utmSource ?? "",
    utm_medium: event.utmMedium ?? "",
    utm_campaign: event.utmCampaign ?? "",
    ref: event.ref ?? "",
    country: event.country ?? "",
    device: event.device ?? "",
    browser: event.browser ?? "",
    os: event.os ?? "",
    attrs: event.attrs ?? {},
    event_id: event.id ?? "",
  }
}

/** The oldest `ts` the center keeps: a month short of the TTL, so a backfill is a replay. */
export function oldestKept(now: Date = new Date()): Date {
  const date = new Date(now)
  date.setUTCMonth(date.getUTCMonth() - RETENTION_MONTHS)
  return date
}
