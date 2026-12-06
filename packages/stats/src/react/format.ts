const nf = new Intl.NumberFormat("en")

export const formatCount = (n: number) => nf.format(Math.round(n))

export function formatPct(pct: number): string {
  return `${pct >= 10 || pct === 0 ? Math.round(pct) : pct.toFixed(1)}%`
}

/** A round ceiling for an axis: 1, 2, 5 times a power of ten. */
export function niceMax(value: number): number {
  if (value <= 0) return 1
  const power = 10 ** Math.floor(Math.log10(value))
  for (const step of [1, 2, 5, 10])
    if (value <= step * power) return step * power
  return 10 * power
}

/** Whole numbers on an axis: full under 10,000, compact above. */
export function formatTick(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`
  if (n >= 10_000) return `${+(n / 1000).toFixed(1)}K`
  return formatCount(n)
}
