import type { DateRange } from "../core/types"

export type Bucket = "day" | "week" | "month"

const DAY_MS = 86_400_000
const DAY = /^\d{4}-\d{2}-\d{2}$/

export function isDay(value: string): boolean {
  return DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
}

export function assertDay(value: string, what = "day"): string {
  if (!isDay(value))
    throw new Error(`${what} must be YYYY-MM-DD, got "${value}"`)
  return value
}

export function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10)
}

export function addDays(day: string, days: number): string {
  return isoDay(new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS))
}

export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS,
  )
}

/** The same number of days straight before a range: what a KPI is compared with. */
export function previousRange(range: DateRange): DateRange {
  const length = daysBetween(range.from, range.to) + 1
  return { from: addDays(range.from, -length), to: addDays(range.from, -1) }
}

/** The first day of the bucket a day falls in (weeks begin on Monday, as the SQL does). */
export function bucketOf(day: string, bucket: Bucket): string {
  if (bucket === "day") return day
  const date = new Date(`${day}T00:00:00Z`)
  if (bucket === "month") return `${day.slice(0, 7)}-01`
  const weekday = (date.getUTCDay() + 6) % 7
  return addDays(day, -weekday)
}

/** Every bucket start from `from` to `to`, so a chart has no gaps. */
export function bucketStarts(range: DateRange, bucket: Bucket): string[] {
  const out: string[] = []
  let current = bucketOf(range.from, bucket)
  while (current <= range.to) {
    out.push(current)
    if (bucket === "day") current = addDays(current, 1)
    else if (bucket === "week") current = addDays(current, 7)
    else {
      const date = new Date(`${current}T00:00:00Z`)
      date.setUTCMonth(date.getUTCMonth() + 1)
      current = isoDay(date)
    }
  }
  return out
}
