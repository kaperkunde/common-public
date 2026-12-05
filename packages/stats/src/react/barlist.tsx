import type { ReactNode } from "react"

import { formatCount } from "./format"
import { CSS } from "./styles"

export type BarListRow = {
  key: string
  label: string
  value: number
  /** Small words beside the label: "Home", "Lead". */
  badges?: string[]
  /** A line under the label: a post's address, a second figure. */
  note?: ReactNode
  /** Makes the label a link. */
  href?: string
}

export type BarListProps = {
  rows: BarListRow[]
  /** What the value is, for the table and the bars' names: "visitors". */
  unit?: string
  empty?: string
}

/**
 * Ranked horizontal bars, longest first as given, each with its value at the
 * tip. Bars grow from one baseline, are 8px thick and scale to the biggest row.
 */
export function BarList({
  rows,
  unit = "visitors",
  empty = "Nothing yet.",
}: BarListProps) {
  if (rows.length === 0)
    return (
      <div className="kks">
        <style>{CSS}</style>
        <p className="kks-empty">{empty}</p>
      </div>
    )
  const max = Math.max(...rows.map((r) => r.value), 1)
  return (
    <div className="kks">
      <style>{CSS}</style>
      <ul className="kks-bars">
        {rows.map((row) => (
          <li
            key={row.key}
            title={`${row.label}: ${formatCount(row.value)} ${unit}`}
          >
            <span style={{ minWidth: 0 }}>
              {row.href ? (
                <a className="kks-label" href={row.href}>
                  {row.label}
                </a>
              ) : (
                <span className="kks-label">{row.label}</span>
              )}
              {row.badges?.map((badge) => (
                <span key={badge} className="kks-badge">
                  {badge}
                </span>
              ))}
              {row.note ? <div className="kks-note">{row.note}</div> : null}
            </span>
            <span className="kks-value">{formatCount(row.value)}</span>
            <span
              className="kks-bar"
              role="img"
              aria-label={`${row.label}: ${formatCount(row.value)} ${unit}`}
              style={{ width: `${(row.value / max) * 100}%` }}
            />
          </li>
        ))}
      </ul>
    </div>
  )
}
