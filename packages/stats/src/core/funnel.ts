import {
  EVENT_NAME_PATTERN,
  FUNNEL_KEY_PATTERN,
  type FunnelDefinition,
  type FunnelFilter,
  type FunnelRow,
  type FunnelSegment,
  type FunnelStep,
  type StatsFunnelDefinition,
  type StatsFunnelFilter,
} from "./types"
import { canonicalSource } from "./source"

/** Above this, the tail of a breakdown is rolled into one "other" segment. */
export const MAX_SEGMENTS = 6

export const OTHER = "other"
export const UNKNOWN = "unknown"

/**
 * Checks and returns a funnel definition. Throws on a bug in the app's
 * declaration (a bad key, no steps, a repeated step), so it fails at boot.
 */
export function defineFunnel<const T extends FunnelDefinition>(def: T): T {
  if (!FUNNEL_KEY_PATTERN.test(def.key))
    throw new Error(`funnel key "${def.key}" must match ${FUNNEL_KEY_PATTERN}`)
  if (!def.name.trim()) throw new Error(`funnel "${def.key}" needs a name`)
  if (def.steps.length < 2)
    throw new Error(`funnel "${def.key}" needs at least two steps`)
  const seen = new Set<string>()
  for (const step of def.steps) {
    if (!EVENT_NAME_PATTERN.test(step.event))
      throw new Error(
        `funnel "${def.key}": step "${step.event}" must match ${EVENT_NAME_PATTERN}`,
      )
    if (seen.has(step.event))
      throw new Error(`funnel "${def.key}": step "${step.event}" is repeated`)
    seen.add(step.event)
    if (!step.label.trim())
      throw new Error(`funnel "${def.key}": step "${step.event}" needs a label`)
  }
  for (const attr of def.breakdowns ?? []) {
    if (!/^[a-z0-9_]{1,32}$/.test(attr))
      throw new Error(
        `funnel "${def.key}": breakdown "${attr}" is not a valid attribute`,
      )
  }
  return def
}

/**
 * The funnel as the center takes it, and the keys of the filters it cannot
 * take: a filter there is one value to keep, so `exclude`, or `include` with
 * several values, has no form on the wire. One such filter would have the
 * center refuse the app's whole declaration, so it is left out instead.
 */
export function wireFunnel(def: FunnelDefinition): {
  funnel: StatsFunnelDefinition
  omitted: string[]
} {
  const { filters, ...rest } = def
  if (!filters) return { funnel: rest, omitted: [] }
  const sent: StatsFunnelFilter[] = []
  const omitted: string[] = []
  for (const { key, label, attr, include, exclude } of filters) {
    const [equals, ...others] = include ?? []
    if (equals && others.length === 0 && !exclude?.includes(equals))
      sent.push({ key, label, attr, equals })
    else omitted.push(key)
  }
  return { funnel: { ...rest, filters: sent }, omitted }
}

/** 1-based index of the furthest declared step among those a journey sent (0 when none). */
export function furthestStep(
  def: Pick<FunnelDefinition, "steps">,
  stepsSeen: Iterable<string>,
): number {
  let reached = 0
  for (const seen of stepsSeen) {
    const index = def.steps.findIndex((s) => s.event === seen)
    if (index + 1 > reached) reached = index + 1
  }
  return reached
}

/** What a funnel can be grouped by, for pickers: source, country and the declared attributes. */
export function funnelGroupings(def: FunnelDefinition): string[] {
  return ["source", "country", ...(def.breakdowns ?? [])]
}

const REGION_NAMES = (() => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" })
  } catch {
    return null
  }
})()

function countryName(code: string): string {
  if (!code) return UNKNOWN
  if (code === OTHER) return OTHER
  try {
    return REGION_NAMES?.of(code) ?? code
  } catch {
    return code
  }
}

function labelOf(groupBy: string, row: FunnelRow): string {
  if (groupBy === "source")
    return row.source ? canonicalSource(row.source) : UNKNOWN
  if (groupBy === "country") return countryName(row.country)
  return row.attrs[groupBy] || UNKNOWN
}

function tally(
  rows: FunnelRow[],
  toLabel: (row: FunnelRow) => string,
): FunnelSegment[] {
  const totals = new Map<string, number>()
  for (const row of rows) {
    const label = toLabel(row)
    totals.set(label, (totals.get(label) ?? 0) + row.count)
  }
  return [...totals]
    .map(([label, count]) => ({ label, count }))
    .filter((seg) => seg.count > 0)
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
}

/**
 * Picks the groups worth naming, once, from the whole funnel. Every step then
 * speaks this one vocabulary: letting each step choose its own top few would
 * let a group sit in "other" at entry and be named further down, so a band
 * would appear from nowhere mid-funnel.
 */
function namedGroups(rows: FunnelRow[], groupBy: string): Set<string> {
  const ranked = tally(rows, (row) => labelOf(groupBy, row))
  const kept =
    ranked.length <= MAX_SEGMENTS ? ranked : ranked.slice(0, MAX_SEGMENTS - 1)
  return new Set(kept.map((seg) => seg.label))
}

function passes(filter: FunnelFilter, row: FunnelRow): boolean {
  const value = row.attrs[filter.attr]
  // Someone who never said what they are is kept: dropping them would hide
  // the very first drop-off.
  if (!value) return true
  if (filter.exclude?.includes(value)) return false
  if (filter.include && !filter.include.includes(value)) return false
  return true
}

/**
 * Builds a funnel's steps from journeys grouped by how far they got.
 *
 * A journey is counted at every step up to the furthest one it reached, so the
 * bars never grow and each gap is a real drop-off. Counting "furthest reached"
 * rather than "has every earlier step" keeps a journey in the funnel when one
 * beacon on the way is lost (an ad blocker, a closed tab mid-flight) instead
 * of silently deleting it from the steps that follow.
 *
 * `groupBy` breaks every step down by `source`, `country` or a declared
 * attribute, so one group can be followed all the way down. `filters` names
 * the definition's filters to apply.
 */
export function buildFunnel(
  rows: FunnelRow[],
  def: FunnelDefinition,
  options: { groupBy?: string; filters?: string[] } = {},
): FunnelStep[] {
  const groupBy = options.groupBy ?? "source"
  const active = (def.filters ?? []).filter((f) =>
    options.filters?.includes(f.key),
  )
  const kept = rows.filter((row) => active.every((f) => passes(f, row)))

  const counts = def.steps.map((_step, i) =>
    kept.reduce((sum, row) => (row.reached > i ? sum + row.count : sum), 0),
  )
  const base = counts[0] ?? 0
  const named = namedGroups(kept, groupBy)

  return def.steps.map((step, i) => {
    const count = counts[i] ?? 0
    const prev = i === 0 ? count : (counts[i - 1] ?? 0)
    const reachedHere = kept.filter((row) => row.reached > i)
    const segments = tally(reachedHere, (row) => {
      const label = labelOf(groupBy, row)
      return named.has(label) ? label : OTHER
    })
    return {
      key: step.event,
      label: step.label,
      count,
      pct: base > 0 ? (count / base) * 100 : 0,
      stepPct: prev > 0 ? (count / prev) * 100 : 0,
      dropped: Math.max(0, prev - count),
      dimension: segments.length > 0 ? groupBy : undefined,
      segments: segments.length > 0 ? segments : undefined,
    }
  })
}
