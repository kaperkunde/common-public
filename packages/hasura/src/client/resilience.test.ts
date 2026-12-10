import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createPendingWrite, passingFailure } from "./pending-write"
import { isPassingStatus, retryWhilePassing } from "./patient"
import { createServerWatch, reloadDecision } from "./server-watch"

describe("asking again through a deploy", () => {
  it("treats a network failure and a 5xx as passing, an answer as final", () => {
    expect(isPassingStatus(0)).toBe(true)
    expect(isPassingStatus(502)).toBe(true)
    expect(isPassingStatus(401)).toBe(false)
    expect(isPassingStatus(200)).toBe(false)
  })

  it("keeps asking until a real answer, backing off, and counts a throw as a failure", async () => {
    const answers: (() => Promise<{ status: number; token?: string }>)[] = [
      () => Promise.reject(new Error("fetch failed")),
      () => Promise.resolve({ status: 502 }),
      () => Promise.resolve({ status: 200, token: "t" }),
    ]
    const waits: number[] = []
    let i = 0
    const result = await retryWhilePassing(
      () => answers[i++]!(),
      (r) => r.token !== undefined,
      {
        wait: async (ms) => {
          waits.push(ms)
        },
      },
    )
    expect(result.token).toBe("t")
    expect(waits).toEqual([2_000, 5_000])
  })

  it("stops on a refusal", async () => {
    const attempt = vi.fn(async () => ({ status: 403 }))
    const result = await retryWhilePassing(attempt, () => false, {
      wait: async () => undefined,
    })
    expect(result.status).toBe(403)
    expect(attempt).toHaveBeenCalledTimes(1)
  })

  it("repeats the last pause", async () => {
    const waits: number[] = []
    let n = 0
    await retryWhilePassing(
      async () => ({ status: ++n < 5 ? 503 : 200 }),
      (r) => r.status === 200,
      {
        retryMs: [1, 2],
        wait: async (ms) => {
          waits.push(ms)
        },
      },
    )
    expect(waits).toEqual([1, 2, 2, 2])
  })
})

describe("a new build on the server", () => {
  const base = {
    own: "a",
    server: "b",
    busy: false,
    typing: false,
    visible: true,
  }
  it("reloads a quiet page at once", () => {
    expect(reloadDecision(base)).toBe("now")
  })
  it("never cuts off what is busy, nor somebody typing: it offers", () => {
    expect(reloadDecision({ ...base, busy: true })).toBe("offer")
    expect(reloadDecision({ ...base, typing: true })).toBe("offer")
    expect(reloadDecision({ ...base, visible: false })).toBe("offer")
  })
  it("does nothing for the same build or one not known yet", () => {
    expect(reloadDecision({ ...base, server: "a" })).toBe("none")
    expect(reloadDecision({ ...base, server: null })).toBe("none")
    expect(reloadDecision({ ...base, own: null })).toBe("none")
  })
})

describe("watching the app's server", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("calls it down after two failures in a row, and up with its build when it answers", async () => {
    let answer: "ok" | "fail" | "hang" = "ok"
    let version = "b1"
    const states: string[] = []
    const watch = createServerWatch({
      check: (signal) =>
        answer === "ok"
          ? Promise.resolve({ ok: true, version })
          : answer === "fail"
            ? Promise.reject(new Error("502"))
            : new Promise((_, reject) =>
                signal.addEventListener("abort", () =>
                  reject(new Error("aborted")),
                ),
              ),
      onChange: (s) => states.push(`${s.server}:${s.version}`),
    })
    watch.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(states).toEqual(["ok:b1"])

    answer = "fail"
    await vi.advanceTimersByTimeAsync(30_000)
    expect(states).toEqual(["ok:b1"])
    await vi.advanceTimersByTimeAsync(2_000)
    expect(states).toEqual(["ok:b1", "down:b1"])

    answer = "ok"
    version = "b2"
    await vi.advanceTimersByTimeAsync(4_000)
    expect(states).toEqual(["ok:b1", "down:b1", "ok:b2"])

    answer = "hang"
    await vi.advanceTimersByTimeAsync(30_000 + 6_000 + 2_000 + 6_000)
    expect(states[states.length - 1]).toBe("down:b2")
    watch.stop()
  })
})

describe("a write made locally first and sent once the connection allows", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("retries on the way, writes only the latest, never out of order", async () => {
    let online = false
    const written: string[] = []
    const landed: string[] = []
    const pending = createPendingWrite<string>({
      write: async (v) => {
        if (!online) throw new TypeError("Failed to fetch")
        written.push(v)
      },
      passing: passingFailure,
      onLanded: (v) => landed.push(v),
    })
    await pending.set("paused")
    expect(pending.pending()).toBe("paused")
    await vi.advanceTimersByTimeAsync(3_000)
    await pending.set("open")
    await pending.set("paused")
    online = true
    pending.flush()
    await vi.advanceTimersByTimeAsync(0)
    expect(written).toEqual(["paused"])
    expect(landed).toEqual(["paused"])
    expect(pending.pending()).toBeNull()
  })

  it("lets go of a write the server refuses", async () => {
    const refused = vi.fn()
    const pending = createPendingWrite<string>({
      write: async () => {
        throw Object.assign(new Error("permission"), {
          graphQLErrors: [{ message: "permission denied" }],
        })
      },
      passing: passingFailure,
      onRefused: refused,
    })
    await pending.set("paused")
    expect(refused).toHaveBeenCalledWith("paused", expect.anything())
    expect(pending.pending()).toBeNull()
  })

  it("sends a write made while another is on its way after it, not beside it", async () => {
    const order: string[] = []
    let release: () => void = () => undefined
    const pending = createPendingWrite<string>({
      write: (v) =>
        new Promise<void>((resolve) => {
          order.push(`start:${v}`)
          release = () => {
            order.push(`end:${v}`)
            resolve()
          }
        }),
      passing: () => true,
    })
    void pending.set("paused")
    void pending.set("open")
    expect(order).toEqual(["start:paused"])
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(order).toEqual(["start:paused", "end:paused", "start:open"])
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(pending.pending()).toBeNull()
  })
})
