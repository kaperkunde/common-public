import { useState } from "react"

import type { FunnelStep } from "../core/types"
import { formatCount, formatPct } from "./format"
import { CSS } from "./styles"

const CHART_W = 560
const LABEL_H = 15
const BAR_H = 22
const LINK_H = 19
const ROW_H = LABEL_H + BAR_H + LINK_H
const SEG_GAP = 2
const HIT_PAD = 4
const TOOLTIP_INSET = 90
const SLOTS = 8
const NEUTRAL = new Set(["other", "unknown"])

const rowTop = (i: number) => i * ROW_H
const barTop = (i: number) => rowTop(i) + LABEL_H

type Palette = {
  fill: (dimension: string, label: string) => string
  rank: (dimension: string, label: string) => number
}

/**
 * A colour for each group that holds across every step: ranked by how big the
 * group was at the earliest step it appears in, so the widest slice leads and
 * the order does not shift as later steps thin out. Residual groups ("other",
 * "unknown") read as absence and never take a slot.
 */
function buildPalette(steps: FunnelStep[]): Palette {
  const totals = new Map<string, Map<string, number>>()
  for (const step of steps) {
    if (!step.dimension || !step.segments) continue
    const byLabel = totals.get(step.dimension) ?? new Map<string, number>()
    for (const seg of step.segments)
      if (!byLabel.has(seg.label)) byLabel.set(seg.label, seg.count)
    totals.set(step.dimension, byLabel)
  }
  const order = new Map<string, number>()
  const fills = new Map<string, string>()
  for (const [dimension, byLabel] of totals) {
    const ranked = [...byLabel]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([label]) => label)
    ranked.forEach((label, rank) => order.set(`${dimension}:${label}`, rank))
    ranked
      .filter((label) => !NEUTRAL.has(label))
      .forEach((label, slot) => {
        fills.set(
          `${dimension}:${label}`,
          slot < SLOTS ? `var(--_s${slot + 1})` : "var(--_neutral)",
        )
      })
  }
  return {
    fill: (dimension, label) =>
      fills.get(`${dimension}:${label}`) ?? "var(--_neutral)",
    rank: (dimension, label) =>
      order.get(`${dimension}:${label}`) ?? Number.MAX_SAFE_INTEGER,
  }
}

type Mark = {
  id: string
  label: string
  count: number
  share: number
  x: number
  w: number
  fill: string
}

function marksFor(step: FunnelStep, barW: number, palette: Palette): Mark[] {
  if (step.count === 0) return []
  if (!step.segments || !step.dimension) {
    return [
      {
        id: step.key,
        label: "all visitors",
        count: step.count,
        share: 100,
        x: 0,
        w: barW,
        fill: "var(--_s1)",
      },
    ]
  }
  const dimension = step.dimension
  const ordered = [...step.segments].sort(
    (a, b) =>
      palette.rank(dimension, a.label) - palette.rank(dimension, b.label),
  )
  return ordered.map((seg, i) => {
    const before = ordered.slice(0, i).reduce((sum, s) => sum + s.count, 0)
    const x = (before / step.count) * barW
    const end = ((before + seg.count) / step.count) * barW
    const last = i === ordered.length - 1
    return {
      id: `${step.key}:${seg.label}`,
      label: seg.label,
      count: seg.count,
      share: (seg.count / step.count) * 100,
      x,
      w: Math.max(0, end - x - (last ? 0 : SEG_GAP)),
      fill: palette.fill(dimension, seg.label),
    }
  })
}

type Hovered = { mark: Mark; x: number; y: number; above: boolean }

export type FunnelChartProps = {
  steps: FunnelStep[]
  /** Names the table for screen readers. Default "Funnel steps". */
  caption?: string
  /** Shown when the funnel has no first step. */
  empty?: string
}

/**
 * A funnel as stacked bars scaled to the first step, each split by the
 * grouping `buildFunnel` was asked for, with the drop-off between steps and a
 * table of the same numbers behind "Breakdown".
 */
export function FunnelChart({
  steps,
  caption = "Funnel steps",
  empty = "No visits to chart yet.",
}: FunnelChartProps) {
  const [hovered, setHovered] = useState<Hovered | null>(null)
  if (steps.length === 0 || (steps[0]?.count ?? 0) === 0)
    return (
      <div className="kks">
        <style>{CSS}</style>
        <p className="kks-empty">{empty}</p>
      </div>
    )

  const palette = buildPalette(steps)
  const base = steps[0]?.count ?? 0
  const totalH = (steps.length - 1) * ROW_H + LABEL_H + BAR_H
  const rows = steps.map((step, i) => ({
    step,
    i,
    marks: marksFor(
      step,
      base > 0 ? (step.count / base) * CHART_W : 0,
      palette,
    ),
  }))

  function show(
    mark: Mark,
    event: { clientX: number; clientY: number; currentTarget: Element },
  ) {
    const rect = event.currentTarget
      .closest("[data-funnel-root]")
      ?.getBoundingClientRect()
    const width = rect?.width ?? 0
    const x = event.clientX - (rect?.left ?? 0)
    const y = event.clientY - (rect?.top ?? 0)
    setHovered({
      mark,
      x:
        width > 0
          ? Math.min(Math.max(x, TOOLTIP_INSET), width - TOOLTIP_INSET)
          : x,
      y,
      above: y > (rect?.height ?? 0) / 2,
    })
  }

  return (
    <div className="kks">
      <style>{CSS}</style>
      <div data-funnel-root style={{ position: "relative" }}>
        <svg
          viewBox={`0 0 ${CHART_W} ${totalH}`}
          aria-hidden="true"
          onPointerLeave={() => setHovered(null)}
        >
          {rows.map(({ step, i, marks }) => (
            <g key={step.key}>
              <text x={0} y={rowTop(i) + 10} className="kks-step">
                {step.label}
              </text>
              <text
                x={CHART_W}
                y={rowTop(i) + 10}
                textAnchor="end"
                className="kks-meta"
              >
                {formatCount(step.count)} · {formatPct(step.pct)}
              </text>
              <rect
                x={0}
                y={barTop(i)}
                width={CHART_W}
                height={BAR_H}
                rx={4}
                className="kks-track"
              />
              {marks.map((mark) => (
                <g
                  key={mark.id}
                  onPointerMove={(e) => show(mark, e)}
                  onPointerDown={(e) => show(mark, e)}
                >
                  <rect
                    x={mark.x}
                    y={barTop(i) - HIT_PAD}
                    width={Math.max(mark.w, 6)}
                    height={BAR_H + HIT_PAD * 2}
                    fill="transparent"
                  />
                  <rect
                    className="kks-mark"
                    x={mark.x}
                    y={barTop(i)}
                    width={mark.count > 0 ? Math.max(mark.w, 2) : 0}
                    height={BAR_H}
                    rx={4}
                    fill={mark.fill}
                    opacity={
                      hovered && hovered.mark.label !== mark.label ? 0.35 : 1
                    }
                  />
                </g>
              ))}
              {i < steps.length - 1 ? (
                <text x={0} y={barTop(i) + BAR_H + 13} className="kks-link">
                  ↓ {formatPct(steps[i + 1]!.stepPct)} continued
                  {steps[i + 1]!.dropped > 0
                    ? ` · ${formatCount(steps[i + 1]!.dropped)} dropped off here`
                    : ""}
                </text>
              ) : null}
            </g>
          ))}
        </svg>

        {hovered ? (
          <div
            role="status"
            className="kks-tip"
            style={{
              left: hovered.x,
              top: hovered.y,
              transform: `translate(-50%, ${hovered.above ? "calc(-100% - 8px)" : "8px"})`,
            }}
          >
            <b>{formatCount(hovered.mark.count)}</b>{" "}
            <span style={{ color: "var(--_muted)" }}>
              {formatPct(hovered.mark.share)} of step
            </span>
            <small>
              <span
                className="kks-swatch"
                style={{ background: hovered.mark.fill }}
              />
              {hovered.mark.label}
            </small>
          </div>
        ) : null}
      </div>

      <details>
        <summary>Breakdown</summary>
        <table>
          <caption className="kks-sr">{caption}</caption>
          <thead>
            <tr>
              <th scope="col">Step</th>
              <th scope="col" className="kks-num">
                Visitors
              </th>
              <th scope="col" className="kks-num">
                Of entry
              </th>
              <th scope="col" className="kks-num">
                Of previous
              </th>
            </tr>
          </thead>
          <tbody>
            {steps.map((step, i) => (
              <FunnelTableRows
                key={step.key}
                step={step}
                first={i === 0}
                palette={palette}
              />
            ))}
          </tbody>
        </table>
      </details>
    </div>
  )
}

function FunnelTableRows({
  step,
  first,
  palette,
}: {
  step: FunnelStep
  first: boolean
  palette: Palette
}) {
  return (
    <>
      <tr>
        <th scope="row" style={{ color: "inherit" }}>
          {step.label}
        </th>
        <td>{formatCount(step.count)}</td>
        <td>{formatPct(step.pct)}</td>
        <td>{first ? "—" : formatPct(step.stepPct)}</td>
      </tr>
      {step.dimension && step.segments
        ? step.segments.map((seg) => (
            <tr key={seg.label} className="kks-sub">
              <td style={{ textAlign: "left", paddingLeft: 16 }}>
                <span
                  className="kks-swatch"
                  style={{
                    background: palette.fill(step.dimension!, seg.label),
                  }}
                />
                {seg.label}
              </td>
              <td>{formatCount(seg.count)}</td>
              <td>
                {step.count > 0
                  ? formatPct((seg.count / step.count) * 100)
                  : "—"}
              </td>
              <td />
            </tr>
          ))
        : null}
    </>
  )
}
