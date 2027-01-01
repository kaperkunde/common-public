import { afterEach, describe, expect, it, vi } from "vitest"

import type { PlanUsage } from "./types"
import {
  createWaker,
  WAKE_GRACE_MS,
  WAKE_LEARN_MS,
  WAKE_PAUSE_MS,
  WAKE_STALE_MS,
  type WakeNotes,
  type WakerOptions,
} from "./waker"

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const T0 = Date.parse("2030-01-01T08:00:00.000Z")
const RESET = T0 + 2 * HOUR
const iso = (ms: number) => new Date(ms).toISOString()

const plan = (
  five: number,
  week = 10,
  reset: number | null = RESET + 5 * HOUR,
  weekReset: number | null = T0 + 72 * HOUR,
): PlanUsage => ({
  five_hour: {
    key: "five_hour",
    label: "5-hour",
    used_percent: five,
    resets_at: reset === null ? null : iso(reset),
  },
  weekly: [
    {
      key: "seven_day",
      label: "Weekly",
      used_percent: week,
      resets_at: weekReset === null ? null : iso(weekReset),
    },
  ],
  extra_usage: null,
})

function setup(over: Partial<WakerOptions> = {}, stored?: WakeNotes) {
  const x = {
    time: T0,
    usage: plan(0) as PlanUsage | null,
    sent: [] as string[],
    errors: [] as [unknown, string | null][],
    stored: stored as WakeNotes | undefined,
  }
  const waker = createWaker({
    notes: stored && structuredClone(stored),
    save: (notes) => void (x.stored = structuredClone(notes)),
    usage: async () => x.usage,
    look: async () => true,
    send: async (id) => void x.sent.push(id),
    onError: (error, id) => x.errors.push([error, id]),
    now: () => x.time,
    ...over,
  })
  const stop = (id: string, at = x.time, until: number | null = RESET) =>
    waker.stopped(id, {
      at: iso(at),
      until: until === null ? null : iso(until),
    })
  const tickAt = (time: number) => {
    x.time = time
    return waker.tick()
  }
  return Object.assign(x, { waker, stop, tickAt })
}

/** A promise settled from outside. */
function gate<T>() {
  let open!: (value: T) => void
  const wait = new Promise<T>((resolve) => (open = resolve))
  return { wait, open }
}

afterEach(() => void vi.useRealTimers())

describe("createWaker", () => {
  it("wakes a session after the reset, once", async () => {
    const x = setup()
    await x.stop("a")
    expect(x.waker.limitOf("a")).toEqual({
      until: iso(RESET),
      wakes_at: iso(RESET + WAKE_GRACE_MS),
    })
    expect(await x.tickAt(RESET)).toBeNull()
    expect(await x.tickAt(RESET + WAKE_GRACE_MS)).toBe("a")
    expect(x.waker.limitOf("a")).toBeNull()
    await x.tickAt(RESET + HOUR)
    expect(x.sent).toEqual(["a"])
  })

  it("does not take up a stop again that was dealt with", async () => {
    const x = setup()
    await x.stop("a", T0)
    await x.stop("b", T0)
    await x.waker.cancel("b")
    await x.tickAt(RESET + WAKE_GRACE_MS)
    for (const id of ["a", "b"]) await x.stop(id, T0)
    await x.tickAt(RESET + HOUR)
    // Nor after the notes of it are gone.
    await x.tickAt(RESET + 2 * WAKE_STALE_MS)
    expect(x.stored!.stops).toEqual([])
    for (const id of ["a", "b"]) await x.stop(id, T0)
    await x.waker.tick()
    expect(x.sent).toEqual(["a"])
  })

  it("wakes a session again only for a later reset", async () => {
    const x = setup()
    await x.stop("a")
    await x.tickAt(RESET + WAKE_GRACE_MS)
    // It stops again and still names the reset it was woken after.
    await x.stop("a", x.time + 1, RESET)
    expect(x.waker.limitOf("a")).toEqual({ until: null, wakes_at: null })
    await x.tickAt(RESET + 30 * MINUTE)
    expect(x.sent).toEqual(["a"])
    await x.stop("a", x.time, RESET + 5 * HOUR)
    await x.tickAt(RESET + 5 * HOUR + WAKE_GRACE_MS)
    expect(x.sent).toEqual(["a", "a"])
  })

  it("wakes one at a time, the first stopped first, with a pause", async () => {
    const x = setup()
    await x.stop("second", T0 + 2)
    await x.stop("first", T0 + 1)
    const at = RESET + WAKE_GRACE_MS
    expect(await x.tickAt(at)).toBe("first")
    expect(await x.tickAt(at + WAKE_PAUSE_MS - 1)).toBeNull()
    expect(await x.tickAt(at + WAKE_PAUSE_MS)).toBe("second")
  })

  it("waits for the reset of a nearly full window", async () => {
    const x = setup()
    await x.stop("a")
    const later = RESET + 5 * HOUR
    x.usage = plan(90, 10, later)
    await x.tickAt(RESET + WAKE_GRACE_MS)
    expect(x.waker.limitOf("a")).toEqual({
      until: iso(RESET),
      wakes_at: iso(later + WAKE_GRACE_MS),
    })
    x.usage = plan(0)
    await x.tickAt(later)
    expect(x.sent).toEqual([])
    await x.tickAt(later + WAKE_GRACE_MS)
    expect(x.sent).toEqual(["a"])
  })

  it("waits for the later reset when two windows are full", async () => {
    const x = setup()
    await x.stop("a")
    const week = T0 + 72 * HOUR
    x.usage = plan(100, 100, RESET + 5 * HOUR, week)
    await x.tickAt(RESET + WAKE_GRACE_MS)
    expect(x.waker.limitOf("a")).toEqual({
      until: iso(week),
      wakes_at: iso(week + WAKE_GRACE_MS),
    })
  })

  it("sends nothing while the plan cannot be told or lags behind", async () => {
    let down = true
    const x = setup({
      usage: async () => {
        if (down) throw new Error("no answer")
        return x.usage
      },
    })
    await x.stop("a")
    const at = RESET + WAKE_GRACE_MS
    await x.tickAt(at)
    expect(x.errors).toHaveLength(1)
    down = false
    for (const usage of [null, plan(100, 10, RESET), plan(95, 10, null)]) {
      x.usage = usage
      expect(await x.tickAt(at)).toBeNull()
    }
    x.usage = plan(0)
    expect(await x.tickAt(at)).toBe("a")
  })

  it("looks up a reset that the stop did not tell, for a while", async () => {
    const x = setup()
    await x.stop("a", T0, null)
    await x.tickAt(T0 + MINUTE)
    expect(x.waker.limitOf("a")).toEqual({ until: null, wakes_at: null })
    x.usage = plan(100, 10, RESET)
    await x.tickAt(T0 + 2 * MINUTE)
    expect(x.waker.limitOf("a")?.until).toBe(iso(RESET))

    const y = setup()
    await y.stop("a", T0, null)
    await y.tickAt(T0 + WAKE_LEARN_MS)
    y.usage = plan(100, 10, RESET)
    await y.tickAt(T0 + WAKE_LEARN_MS + MINUTE)
    expect(y.waker.limitOf("a")).toEqual({ until: null, wakes_at: null })

    const z = setup()
    await z.stop("a", T0, null)
    await z.stop("a", T0, RESET)
    expect(z.waker.limitOf("a")?.until).toBe(iso(RESET))
  })

  it("leaves alone what went on, was cancelled or is long past", async () => {
    const x = setup()
    for (const id of ["a", "b", "c"]) await x.stop(id)
    await x.waker.wentOn("a")
    await x.waker.cancel("a")
    expect(x.waker.limitOf("a")).toBeNull()
    await x.waker.cancel("b")
    expect(x.waker.limitOf("b")).toEqual({ until: iso(RESET), wakes_at: null })
    await x.tickAt(RESET + WAKE_GRACE_MS + WAKE_STALE_MS)
    expect(x.sent).toEqual([])
    expect(x.waker.limitOf("b")).toBeNull()
  })

  it("looks last, and goes on to the next when there is nothing to do", async () => {
    const looked: string[] = []
    const x = setup({
      look: async (id) => {
        looked.push(id)
        if (id === "broken") throw new Error("no answer")
        return id === "stopped"
      },
    })
    await x.stop("gone", T0)
    await x.stop("broken", T0 + 1)
    await x.stop("stopped", T0 + 2)
    expect(await x.tickAt(RESET + WAKE_GRACE_MS)).toBe("stopped")
    expect(x.errors.map(([, id]) => id)).toEqual(["broken"])
    await x.tickAt(RESET + HOUR)
    expect(looked).toEqual(["gone", "broken", "stopped", "broken"])
    expect(x.sent).toEqual(["stopped"])
  })

  it.each(["wentOn", "cancel", "stopped"] as const)(
    "sends nothing when %s comes during the last look",
    async (what) => {
      const look = gate<boolean>()
      const looking = gate<void>()
      const x = setup({
        look: () => {
          looking.open()
          return look.wait
        },
      })
      await x.stop("a")
      const tick = x.tickAt(RESET + WAKE_GRACE_MS)
      await looking.wait
      expect(await x.waker.tick()).toBeNull() // never two at once
      if (what === "stopped") await x.stop("a", x.time, RESET + 5 * HOUR)
      else await x.waker[what]("a")
      look.open(true)
      expect(await tick).toBeNull()
      expect(x.sent).toEqual([])
      expect(x.waker.limitOf("a")?.wakes_at ?? null).toBe(
        what === "stopped" ? iso(RESET + 5 * HOUR + WAKE_GRACE_MS) : null,
      )
    },
  )

  it("neither forgets nor repeats over a restart", async () => {
    const x = setup()
    await x.stop("a")
    await x.stop("b", T0 + 1)
    const sending = gate<void>()
    const y = setup(
      { send: async () => (sending.open(), new Promise(() => {})) },
      x.stored,
    )
    void y.tickAt(RESET + WAKE_GRACE_MS)
    await sending.wait
    // Stopped while it sent: that one may have gone in, the other is to do.
    const z = setup({}, y.stored)
    expect(await z.tickAt(RESET + WAKE_GRACE_MS + MINUTE)).toBeNull()
    expect(await z.tickAt(RESET + HOUR)).toBe("b")
    await z.tickAt(RESET + 2 * HOUR)
    expect(z.sent).toEqual(["b"])
  })

  it("does not send what it could not store, nor repeat a failed sending", async () => {
    let full = false
    let sends = 0
    const x = setup({
      save: () => {
        if (full) throw new Error("disk full")
      },
      send: async () => {
        sends++
        throw new Error("lost")
      },
    })
    await x.stop("a")
    full = true
    expect(await x.tickAt(RESET + WAKE_GRACE_MS)).toBeNull()
    expect(sends).toBe(0)
    full = false
    await x.waker.tick()
    await x.tickAt(RESET + HOUR)
    expect(sends).toBe(1)
    expect(x.errors.map(([e]) => (e as Error).message)).toEqual([
      "disk full",
      "lost",
    ])
  })

  it("stores one at a time", async () => {
    let running = 0
    let most = 0
    const x = setup({
      save: async () => {
        most = Math.max(most, ++running)
        await Promise.resolve()
        running--
      },
    })
    await Promise.all(["a", "b", "c"].map((id) => x.stop(id)))
    expect(most).toBe(1)
  })

  it("turned off, says until when and wakes nothing", async () => {
    vi.useFakeTimers()
    const x = setup({ enabled: false })
    await x.stop("a")
    expect(x.waker.limitOf("a")).toEqual({ until: iso(RESET), wakes_at: null })
    x.waker.start()
    expect(vi.getTimerCount()).toBe(0)
    await x.tickAt(RESET + HOUR)
    expect(x.sent).toEqual([])
  })

  it("ticks every minute until it is stopped", async () => {
    vi.useFakeTimers()
    const x = setup()
    await x.stop("a")
    await x.stop("b")
    const stop = x.waker.start()
    x.time = RESET + WAKE_GRACE_MS
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(x.sent).toEqual(["a"])
    stop()
    x.time += HOUR
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    expect(x.sent).toEqual(["a"])
  })

  it("takes only a time for when it stopped", async () => {
    const x = setup()
    await expect(
      x.waker.stopped("a", { at: "soon", until: null }),
    ).rejects.toThrow(TypeError)
  })
})
