/**
 * Watches the app's own server through a health route the app names: whether it answers, and which build it runs
 * (a deploy replaces it). Asked every `everyMs` while the page is visible, and at once when asked
 * (the network came back, the page was shown). One failure is asked again after `retryMs` before
 * the server is called down, so a single lost request is not a "Reconnecting…"; a request with no
 * answer by `timeoutMs` has failed (a dead zone hangs requests rather than failing them).
 */

export type ServerState = {
  server: "ok" | "down"
  /** The build the server last said it runs; null until it has answered once. */
  version: string | null
}

export type ServerWatchOptions = {
  /** One look: resolves with the server's build, rejects (or resolves `ok: false`) on a failure. */
  check: (
    signal: AbortSignal,
  ) => Promise<{ ok: boolean; version?: string | null }>
  onChange: (state: ServerState) => void
  everyMs?: number
  retryMs?: number
  timeoutMs?: number
  /** Whether to look now (the page is visible); a hidden page is looked at once it shows. */
  active?: () => boolean
  setTimeout?: (fn: () => void, ms: number) => unknown
  clearTimeout?: (handle: unknown) => void
}

export const SERVER_EVERY_MS = 30_000
export const SERVER_RETRY_MS = 2_000
export const SERVER_TIMEOUT_MS = 6_000

export const createServerWatch = (options: ServerWatchOptions) => {
  const everyMs = options.everyMs ?? SERVER_EVERY_MS
  const retryMs = options.retryMs ?? SERVER_RETRY_MS
  const timeoutMs = options.timeoutMs ?? SERVER_TIMEOUT_MS
  const setTimer = options.setTimeout ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer =
    options.clearTimeout ??
    ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  const active = options.active ?? (() => true)
  let state: ServerState = { server: "ok", version: null }
  let failures = 0
  let timer: unknown = null
  let running = false
  let inFlight = false

  const publish = (next: ServerState) => {
    if (next.server === state.server && next.version === state.version) return
    state = next
    options.onChange(state)
  }
  const schedule = (ms: number) => {
    if (timer !== null) clearTimer(timer)
    timer = running ? setTimer(() => void look(), ms) : null
  }

  const look = async () => {
    if (!running || inFlight) return
    if (!active()) return schedule(everyMs)
    inFlight = true
    const abort = new AbortController()
    const late = setTimer(() => abort.abort(), timeoutMs)
    let answer: { ok: boolean; version?: string | null } | null = null
    try {
      answer = await options.check(abort.signal)
    } catch {
      answer = null
    } finally {
      clearTimer(late)
      inFlight = false
    }
    if (!running) return
    if (answer?.ok) {
      failures = 0
      publish({ server: "ok", version: answer.version ?? state.version })
      schedule(everyMs)
      return
    }
    failures++
    if (failures >= 2) publish({ ...state, server: "down" })
    schedule(retryMs * Math.min(failures, 4))
  }

  return {
    start() {
      running = true
      schedule(0)
    },
    /** Look now (the page came back, the network did, the socket reconnected). */
    now() {
      if (running) void look()
    },
    stop() {
      running = false
      if (timer !== null) clearTimer(timer)
      timer = null
    },
    state: () => state,
  }
}

/**
 * When a page whose server has been replaced (a deploy) loads the new one. Never while something
 * on the page cannot survive a reload (`busy`: audio playing, a form being filled): it offers the
 * reload instead. A page that is not visible offers too.
 */
export type ReloadDecision =
  /** Nothing to do: the same build, or the server's is not known. */
  | "none"
  | "now"
  /** A new build, but not now: say an update is ready, with a Reload control. */
  | "offer"

export const reloadDecision = (input: {
  /** The build this page was made from. */
  own: string | null
  /** The build the server says it runs, null while unknown. */
  server: string | null
  /** Something here a reload would cut off (media playing, say). */
  busy: boolean
  /** A text field has the focus. */
  typing: boolean
  visible: boolean
}): ReloadDecision => {
  if (!input.own || !input.server || input.own === input.server) return "none"
  if (input.busy || input.typing || !input.visible) return "offer"
  return "now"
}
