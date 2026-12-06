import { useState } from "react"

import { formatCount, formatTick, niceMax } from "./format"
import { CSS } from "./styles"

export type TrendSeries = {
  /** The legend's and the tooltip's name for it. */
  name: string
  /** One value per label. */
  values: number[]
}

export type TrendChartProps = {
  /** One label per point: a bucket's first day, `2026-12-05`. */
  labels: string[]
  /** One or two series; the first leads and takes the first colour. */
  series: TrendSeries[]
  /** Says a label in words for the axis, the tooltip and the table. Default: the label as it is. */
  formatLabel?: (label: string) => string
  /** Names the chart for screen readers. */
  caption?: string
  empty?: string
}

const W = 640
const H = 220
const M = { left: 44, right: 12, top: 10, bottom: 26 }
const PLOT_W = W - M.left - M.right
const PLOT_H = H - M.top - M.bottom
const SLOT = ["var(--_s1)", "var(--_s2)"]

/**
 * Area and line over time for one or two series on one axis, with a crosshair
 * and tooltip, a legend when there are two, and the same numbers in a table
 * behind "Data".
 */
export function TrendChart({
  labels,
  series,
  formatLabel = (l) => l,
  caption = "Visits over time",
  empty = "No visits to chart yet.",
}: TrendChartProps) {
  const [hover, setHover] = useState<number | null>(null)
  const shown = series.slice(0, 2)
  const total = shown.reduce(
    (sum, s) => sum + s.values.reduce((a, b) => a + b, 0),
    0,
  )
  if (labels.length === 0 || shown.length === 0 || total === 0)
    return (
      <div className="kks">
        <style>{CSS}</style>
        <p className="kks-empty">{empty}</p>
      </div>
    )

  const max = niceMax(Math.max(...shown.flatMap((s) => s.values), 1))
  const x = (i: number) =>
    M.left +
    (labels.length === 1 ? PLOT_W / 2 : (i / (labels.length - 1)) * PLOT_W)
  const y = (v: number) => M.top + PLOT_H - (v / max) * PLOT_H
  const ticks = [0, max / 2, max]
  const labelAt = [
    0,
    Math.floor((labels.length - 1) / 2),
    labels.length - 1,
  ].filter((v, i, a) => a.indexOf(v) === i)

  const line = (values: number[]) =>
    values
      .map(
        (v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`,
      )
      .join(" ")
  const area = (values: number[]) =>
    `${line(values)} L${x(values.length - 1).toFixed(1)} ${y(0)} L${x(0).toFixed(1)} ${y(0)} Z`

  function move(event: { clientX: number; currentTarget: Element }) {
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width === 0) return
    const px = ((event.clientX - rect.left) / rect.width) * W
    const index = Math.round(((px - M.left) / PLOT_W) * (labels.length - 1))
    setHover(Math.min(Math.max(index, 0), labels.length - 1))
  }

  return (
    <div className="kks">
      <style>{CSS}</style>
      {shown.length > 1 ? (
        <ul className="kks-legend">
          {shown.map((s, i) => (
            <li key={s.name}>
              <span className="kks-swatch" style={{ background: SLOT[i] }} />
              {s.name}
            </li>
          ))}
        </ul>
      ) : null}
      <div style={{ position: "relative" }}>
        <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          {ticks.map((t) => (
            <g key={t}>
              <line
                className="kks-grid"
                x1={M.left}
                x2={W - M.right}
                y1={y(t)}
                y2={y(t)}
              />
              <text
                className="kks-tick"
                x={M.left - 6}
                y={y(t) + 4}
                textAnchor="end"
              >
                {formatTick(t)}
              </text>
            </g>
          ))}
          {labelAt.map((i, n) => (
            <text
              key={i}
              className="kks-tick"
              x={x(i)}
              y={H - 6}
              textAnchor={
                n === 0 && labelAt.length > 1
                  ? "start"
                  : i === labels.length - 1 && labelAt.length > 1
                    ? "end"
                    : "middle"
              }
            >
              {formatLabel(labels[i]!)}
            </text>
          ))}
          {shown.map((s, k) => (
            <g key={s.name}>
              <path d={area(s.values)} fill={SLOT[k]} opacity={0.1} />
              <path
                d={line(s.values)}
                fill="none"
                stroke={SLOT[k]}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              <circle
                cx={x(hover ?? s.values.length - 1)}
                cy={y(s.values[hover ?? s.values.length - 1] ?? 0)}
                r={4}
                fill={SLOT[k]}
                stroke="var(--_surface)"
                strokeWidth={2}
              />
            </g>
          ))}
          {hover !== null ? (
            <line
              className="kks-grid"
              x1={x(hover)}
              x2={x(hover)}
              y1={M.top}
              y2={M.top + PLOT_H}
            />
          ) : null}
          <rect
            x={M.left}
            y={M.top}
            width={PLOT_W}
            height={PLOT_H}
            fill="transparent"
            onPointerMove={move}
            onPointerDown={move}
            onPointerLeave={() => setHover(null)}
          />
        </svg>
        {hover !== null ? (
          <div
            role="status"
            className="kks-tip"
            style={{
              left: `${(x(hover) / W) * 100}%`,
              top: 0,
              transform: `translate(${hover > labels.length / 2 ? "calc(-100% - 10px)" : "10px"}, 0)`,
            }}
          >
            <small>{formatLabel(labels[hover]!)}</small>
            {shown.map((s, k) => (
              <div key={s.name}>
                <span className="kks-swatch" style={{ background: SLOT[k] }} />
                <b>{formatCount(s.values[hover] ?? 0)}</b> {s.name}
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <details>
        <summary>Data</summary>
        <table>
          <caption className="kks-sr">{caption}</caption>
          <thead>
            <tr>
              <th scope="col">When</th>
              {shown.map((s) => (
                <th key={s.name} scope="col" className="kks-num">
                  {s.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {labels.map((label, i) => (
              <tr key={label}>
                <th scope="row" style={{ color: "inherit" }}>
                  {formatLabel(label)}
                </th>
                {shown.map((s) => (
                  <td key={s.name}>{formatCount(s.values[i] ?? 0)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  )
}
