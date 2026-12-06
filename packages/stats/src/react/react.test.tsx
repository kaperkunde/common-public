/** @vitest-environment happy-dom */
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { buildFunnel, defineFunnel } from "../index"
import { BarList, FunnelChart, TrendChart } from "./index"

beforeAll(() => {
  ;(
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true
})

let root: Root | undefined
let host: HTMLElement | undefined
afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
})

function render(node: React.ReactNode): HTMLElement {
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(node))
  return host
}

const def = defineFunnel({
  key: "signup",
  name: "Sign-up",
  steps: [
    { event: "landing", label: "Landing" },
    { event: "account", label: "Account created" },
  ],
})

describe("FunnelChart", () => {
  const rows = [
    { reached: 2, source: "google", country: "NL", attrs: {}, count: 6 },
    { reached: 1, source: "direct", country: "NL", attrs: {}, count: 4 },
  ]

  it("draws a bar per step with its count, the drop-off and a table of the same numbers", () => {
    const el = render(<FunnelChart steps={buildFunnel(rows, def)} />)
    const text = el.textContent ?? ""
    expect(text).toContain("Landing")
    expect(text).toContain("10 · 100%")
    expect(text).toContain("6 · 60%")
    expect(text).toContain("60% continued")
    expect(text).toContain("4 dropped off here")
    const table = el.querySelector("table")!
    expect(table.querySelectorAll("tbody tr").length).toBeGreaterThanOrEqual(4)
    expect(table.textContent).toContain("google")
  })

  it("says so instead of drawing an empty funnel", () => {
    const el = render(
      <FunnelChart steps={buildFunnel([], def)} empty="Nobody yet" />,
    )
    expect(el.textContent).toContain("Nobody yet")
    expect(el.querySelector("svg")).toBeNull()
  })

  it("keeps a group's colour the same at every step", () => {
    const el = render(<FunnelChart steps={buildFunnel(rows, def)} />)
    const fills = [...el.querySelectorAll("rect.kks-mark")].map((r) =>
      r.getAttribute("fill"),
    )
    // google leads in both steps, direct only in the first.
    expect(fills[0]).toBe(fills[2])
    expect(new Set(fills).size).toBe(2)
  })
})

describe("TrendChart", () => {
  it("draws the series, a legend for two, and a table", () => {
    const el = render(
      <TrendChart
        labels={["2026-12-01", "2026-12-02", "2026-12-03"]}
        series={[
          { name: "Visitors", values: [1, 5, 3] },
          { name: "Pageviews", values: [2, 9, 4] },
        ]}
      />,
    )
    expect(el.querySelectorAll("path[stroke]")).toHaveLength(2)
    expect(el.querySelector(".kks-legend")?.textContent).toContain("Pageviews")
    expect(el.querySelectorAll("tbody tr")).toHaveLength(3)
  })

  it("has no legend for one series and says so for no data", () => {
    const one = render(
      <TrendChart
        labels={["a", "b"]}
        series={[{ name: "Visitors", values: [1, 2] }]}
      />,
    )
    expect(one.querySelector(".kks-legend")).toBeNull()
    act(() =>
      root!.render(
        <TrendChart
          labels={["a"]}
          series={[{ name: "V", values: [0] }]}
          empty="Quiet"
        />,
      ),
    )
    expect(host!.textContent).toContain("Quiet")
  })
})

describe("BarList", () => {
  it("scales to the biggest row, links and badges", () => {
    const el = render(
      <BarList
        rows={[
          { key: "/", label: "/", value: 10, badges: ["Home"] },
          {
            key: "/features",
            label: "/features",
            value: 5,
            href: "/x",
            badges: ["Lead"],
          },
        ]}
      />,
    )
    const bars = [...el.querySelectorAll<HTMLElement>(".kks-bar")]
    expect(bars.map((b) => b.style.width)).toEqual(["100%", "50%"])
    expect(el.querySelector("a")?.getAttribute("href")).toBe("/x")
    expect(el.textContent).toContain("Home")
    expect(el.textContent).toContain("Lead")
  })
  it("says when there is nothing", () => {
    expect(render(<BarList rows={[]} empty="None" />).textContent).toContain(
      "None",
    )
  })
})
