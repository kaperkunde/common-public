import type { PlanUsage } from "./types"

/**
 * Going on with sessions that a usage limit stopped, by the same rules in
 * every provider. The provider says that its limit stopped a session
 * (only it knows its own message) and how to read the plan, look at a
 * session and send to it; when to go on, and whether, is decided here.
 */

const MINUTE = 60_000

/** How long after a reset a session is woken: clocks differ a little. */
export const WAKE_GRACE_MS = MINUTE
/** Between two sessions, so that the plan shows what the first one uses. */
export const WAKE_PAUSE_MS = 5 * MINUTE
/** From this percentage on, a window has no room for a session woken by itself. */
export const WAKE_NEARLY_FULL = 90
/** So long after its time a session is left alone: nobody expects it by then. */
export const WAKE_STALE_MS = 24 * 60 * MINUTE
/** How long the plan is asked for a reset that the stop did not tell. */
export const WAKE_LEARN_MS = 60 * MINUTE

/** What is remembered of one stopped session. Times are ISO 8601. */
export type WakeNote = {
  session_id: string
  /** When the limit stopped it: what tells one stop from the next. */
  stopped_at: string
  /** The limit's reset; null while not known. */
  until: string | null
  /** The earliest it is woken; null while the reset is not known. */
  wakes_at: string | null
  /** When it was last woken, for this stop or an earlier one. */
  woken_at: string | null
  /**
   * waiting: to be woken. off: still stopped, and never woken for this
   * stop. went_on: woken, or somebody sent it a message first.
   */
  state: "waiting" | "off" | "went_on"
}

/** All a waker remembers, as plain JSON for the provider's own store. */
export type WakeNotes = {
  /** When a session was last woken, whichever it was. */
  last_woken_at: string | null
  stops: WakeNote[]
}

export type WakerOptions = {
  /**
   * What `save` last stored, or nothing the first time. The waker changes
   * this object in place, so it may be a part of a larger one.
   */
  notes?: WakeNotes
  /**
   * Stores the notes durably before it resolves: a restart then neither
   * forgets a session nor wakes it twice. Calls never overlap.
   */
  save(notes: WakeNotes): Promise<void> | void
  /**
   * The plan's usage, read afresh, with only the windows that count for
   * these sessions. Null, or a throw, when it cannot be told: nothing is
   * woken then, and it is asked again later.
   */
  usage(): Promise<PlanUsage | null>
  /**
   * The last look, right before `send`: whether the session is still
   * stopped by the limit, with nobody having gone on with it or closed it.
   * False leaves it alone for good; after a throw it is looked at again.
   */
  look(sessionId: string): Promise<boolean>
  /**
   * Sends the message that makes it go on, and resolves once it is in,
   * not when the turn ends. A throw is reported and not tried again: the
   * message may have gone in.
   */
  send(sessionId: string): Promise<void>
  /** False turns waking off; stops are still noted. Default true. */
  enabled?: boolean
  /** Told of what failed in `save`, `usage`, `look` and `send`. */
  onError?(error: unknown, sessionId: string | null): void
  /** The time in ms, for tests. */
  now?(): number
}

export type Waker = {
  /**
   * Notes that the limit stopped a session at `at`, until `until` (null
   * when the message does not say: the plan is then asked). Safe to call
   * again for the same stop, which `at` tells: a stop that was dealt with
   * is not taken up again.
   */
  stopped(
    sessionId: string,
    stop: { at: string; until: string | null },
  ): Promise<void>
  /** Somebody sent it a message, or it is gone: no longer stopped. */
  wentOn(sessionId: string): Promise<void>
  /** It is not to be woken for this stop, as after an interrupt. */
  cancel(sessionId: string): Promise<void>
  /**
   * For the session's `limited`, beside the provider's `reason`; null when
   * no limit is known to stop it.
   */
  limitOf(
    sessionId: string,
  ): { until: string | null; wakes_at: string | null } | null
  /** Wakes at most one session; answers its id, or null. */
  tick(): Promise<string | null>
  /** Ticks every minute, until the function it answers is called. */
  start(): () => void
}

const iso = (ms: number) => new Date(ms).toISOString()
/** A time in ms; NaN when there is none or it cannot be read. */
const ms = (at: string | null) => (at === null ? NaN : Date.parse(at))

/** The latest reset of the windows used so far or more, if there are any. */
function fullUntil(
  plan: PlanUsage,
  percent: number,
): { reset: number | null } | null {
  const windows = [plan.five_hour, ...plan.weekly].filter(
    (w) => w !== null && w.used_percent >= percent,
  )
  if (windows.length === 0) return null
  const resets = windows.map((w) => ms(w!.resets_at)).filter((t) => t > 0)
  return { reset: resets.length ? Math.max(...resets) : null }
}

/**
 * Wakes sessions after a usage limit: once its reset has passed, one at a
 * time with a pause between two, not while a window of the plan is nearly
 * full, at most once per session and reset, and after a last look. One
 * waker for each account, as its sessions share the plan.
 */
export function createWaker(options: WakerOptions): Waker {
  const notes = options.notes ?? { last_woken_at: null, stops: [] }
  const enabled = options.enabled ?? true
  const now = options.now ?? Date.now
  let busy = false
  /** The note being woken, until something else happens to its session. */
  let claimed: WakeNote | null = null
  let saving: Promise<void> = Promise.resolve()

  const report = (error: unknown, id: string | null = null) =>
    options.onError?.(error, id)

  /** One save at a time, so that an older one never lands last. */
  function save(): Promise<void> {
    const next = saving.then(() => options.save(notes))
    saving = next.catch(() => {})
    return next
  }

  const find = (id: string) => notes.stops.find((n) => n.session_id === id)

  function plan(note: WakeNote, until: number, wake = until) {
    note.until = iso(until)
    note.wakes_at = iso(wake + WAKE_GRACE_MS)
  }

  /** The reset, unless it is one the session was woken after already. */
  function resetOf(until: string | null, wokenAt: string | null) {
    const at = ms(until)
    return Number.isNaN(at) || at <= ms(wokenAt) ? null : at
  }

  /** Gives up on what is too late, and forgets what can no longer matter. */
  function tidy(at: number): boolean {
    let changed = false
    for (const note of notes.stops) {
      const end =
        note.wakes_at === null
          ? ms(note.stopped_at) + WAKE_LEARN_MS
          : ms(note.wakes_at) + WAKE_STALE_MS
      if (note.state !== "waiting" || at < end) continue
      note.state = "off"
      changed = true
    }
    const kept = notes.stops.filter((note) => {
      const last = [note.stopped_at, note.until, note.wakes_at, note.woken_at]
      const times = last.map(ms).filter((t) => !Number.isNaN(t))
      // Past this, the same stop told again is too late to be woken for.
      return (
        note.state === "waiting" ||
        at < Math.max(...times) + WAKE_GRACE_MS + WAKE_STALE_MS
      )
    })
    if (kept.length < notes.stops.length) {
      notes.stops.splice(0, notes.stops.length, ...kept)
      changed = true
    }
    return changed
  }

  async function settle(id: string, state: "off" | "went_on") {
    const note = find(id)
    const waking = claimed !== null && claimed === note
    if (waking) claimed = null
    if (!note || note.state === state) return
    // One that went on is not stopped again by a later interrupt.
    if (note.state === "went_on" && !waking) return
    note.state = state
    await save()
  }

  /** Claims, looks and sends; whether the message was sent. */
  async function wake(note: WakeNote, at: number): Promise<boolean> {
    const before = [note.woken_at, notes.last_woken_at] as const
    const giveBack = (state: WakeNote["state"]) => {
      notes.last_woken_at = before[1]
      note.woken_at = before[0]
      if (claimed === note) note.state = state
      claimed = null
    }
    claimed = note
    note.state = "went_on"
    note.woken_at = notes.last_woken_at = iso(at)
    try {
      // Stored first: a stop halfway loses this wake rather than repeat it.
      await save()
    } catch (error) {
      giveBack("waiting")
      throw error
    }
    let still: boolean
    try {
      still = await options.look(note.session_id)
    } catch (error) {
      report(error, note.session_id)
      giveBack("waiting")
      await save()
      return false
    }
    // Nothing is awaited between this and the sending.
    if (!still || claimed !== note) {
      giveBack("went_on")
      await save()
      return false
    }
    claimed = null
    try {
      await options.send(note.session_id)
    } catch (error) {
      report(error, note.session_id)
    }
    return true
  }

  async function tick(): Promise<string | null> {
    if (!enabled || busy) return null
    busy = true
    try {
      const at = now()
      if (tidy(at)) await save()
      const waiting = notes.stops.filter((n) => n.state === "waiting")
      const unknown = waiting.filter((n) => n.wakes_at === null)
      const paused = at < ms(notes.last_woken_at) + WAKE_PAUSE_MS
      const due = waiting
        .filter((n) => !paused && ms(n.wakes_at) <= at)
        .sort((a, b) => ms(a.stopped_at) - ms(b.stopped_at))
      if (unknown.length + due.length === 0) return null

      const usage = await options.usage()
      if (!usage) return null
      const full = fullUntil(usage, 100)
      const nearly = fullUntil(usage, WAKE_NEARLY_FULL)
      if (nearly) {
        // A reset that is not ahead is the plan lagging behind: asked again.
        const wakeAt = nearly.reset ?? 0
        const until = full?.reset ?? 0
        if (until > at)
          for (const note of [...unknown, ...due]) plan(note, until, wakeAt)
        else if (wakeAt > at)
          for (const note of due) note.wakes_at = iso(wakeAt + WAKE_GRACE_MS)
        else return null
        await save()
        return null
      }
      for (const note of due)
        // It may have gone on, or stopped anew, during what was awaited.
        if (note.state === "waiting" && find(note.session_id) === note)
          if (await wake(note, at)) return note.session_id
      return null
    } catch (error) {
      report(error)
      return null
    } finally {
      busy = false
    }
  }

  return {
    async stopped(id, stop) {
      const at = ms(stop.at)
      if (Number.isNaN(at)) throw new TypeError("stopped: at is not a time")
      const old = find(id)
      if (old && at <= ms(old.stopped_at)) {
        // The same stop again: only a reset not known before is news.
        const reset = resetOf(stop.until, old.woken_at)
        if (at < ms(old.stopped_at) || old.until !== null || reset === null)
          return
        plan(old, reset)
        return save()
      }
      const note: WakeNote = {
        session_id: id,
        stopped_at: iso(at),
        until: null,
        wakes_at: null,
        woken_at: old?.woken_at ?? null,
        state: "waiting",
      }
      const reset = resetOf(stop.until, note.woken_at)
      if (reset !== null) plan(note, reset)
      if (claimed?.session_id === id) claimed = null
      if (old) notes.stops.splice(notes.stops.indexOf(old), 1)
      notes.stops.push(note)
      await save()
    },
    wentOn: (id) => settle(id, "went_on"),
    cancel: (id) => settle(id, "off"),
    limitOf(id) {
      const note = find(id)
      if (!note || note.state === "went_on") return null
      const wakes = enabled && note.state === "waiting"
      if (!wakes && ms(note.until) <= now()) return null
      return { until: note.until, wakes_at: wakes ? note.wakes_at : null }
    },
    tick,
    start() {
      if (!enabled) return () => {}
      const timer = setInterval(() => void tick(), MINUTE)
      timer.unref()
      return () => clearInterval(timer)
    },
  }
}
