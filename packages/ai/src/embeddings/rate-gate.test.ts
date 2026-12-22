import { describe, expect, it } from "vitest"

import { backoffMs, createRateGate, parseRetryAfter } from "./rate-gate"

const clock = () => {
  const state = {
    time: 1_000_000,
    slept: [] as number[],
    now: () => state.time,
    sleep: async (ms: number) => {
      state.slept.push(ms)
      state.time += ms
    },
  }
  return state
}

describe("createRateGate", () => {
  it("spaces requests by the minimum interval", async () => {
    const time = clock()
    const gate = createRateGate({ ...time, minIntervalMs: 20_000 })
    const deadline = time.time + 60_000

    await gate.acquire(deadline)
    await gate.acquire(deadline)
    await gate.acquire(deadline)

    expect(time.slept).toEqual([20_000, 20_000])
  })

  it("refuses without waiting when the turn is past the deadline", async () => {
    const time = clock()
    const gate = createRateGate({ ...time, minIntervalMs: 0 })

    gate.cool(20_000)

    expect(await gate.acquire(time.time + 10_000)).toBe(false)
    expect(time.slept).toEqual([])
    expect(gate.availableAt() - time.time).toBe(20_000)
  })
})

describe("backoff", () => {
  it("doubles up to a minute", () => {
    expect([0, 1, 2, 20].map((n) => backoffMs(n, () => 0))).toEqual([
      1_000, 2_000, 4_000, 60_000,
    ])
  })

  it("reads Retry-After as seconds or a date", () => {
    const now = Date.parse("2026-09-28T12:00:00Z")

    expect(parseRetryAfter("12", now)).toBe(12_000)
    expect(parseRetryAfter("Mon, 28 Sep 2026 12:00:30 GMT", now)).toBe(30_000)
    expect(parseRetryAfter(null, now)).toBeUndefined()
    expect(parseRetryAfter("soon", now)).toBeUndefined()
  })
})
