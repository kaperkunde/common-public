import {
  CombinedGraphQLErrors,
  ServerError,
  ServerParseError,
} from "@apollo/client/errors"

import { isConnectionLost } from "./lost"

/**
 * A write a press made locally first (a control that shows the press at once) that has yet to reach the server:
 * tried, and tried again with backoff while it fails on the way (a dead zone, a deploy), until it
 * lands, the server refuses it, or a newer press of the same kind takes its place. `flush` tries
 * at once (the connection came back). Only the latest value is ever written: Pause, Play, Pause
 * pressed in a tunnel write paused once.
 */

export type PendingWriteOptions<T> = {
  write: (value: T) => Promise<unknown>
  /** True when the failure is on the way (no network, a 5xx), so it is worth asking again. */
  passing: (error: unknown) => boolean
  /** It landed. */
  onLanded?: (value: T) => void
  /** The server refused it (not on the way): the caller follows the server instead. */
  onRefused?: (value: T, error: unknown) => void
  /** The first failure on the way, for the log (never every retry). */
  onFirstFailure?: (value: T, error: unknown) => void
  onChange?: (pending: boolean) => void
  retryMs?: readonly number[]
  setTimeout?: (fn: () => void, ms: number) => unknown
  clearTimeout?: (handle: unknown) => void
}

export const PENDING_RETRY_MS: readonly number[] = [1000, 2000, 4000, 8000]

export const createPendingWrite = <T>(options: PendingWriteOptions<T>) => {
  const retryMs = options.retryMs ?? PENDING_RETRY_MS
  const setTimer = options.setTimeout ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer =
    options.clearTimeout ??
    ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  let pending: { value: T; seq: number } | null = null
  let seq = 0
  let failures = 0
  let timer: unknown = null
  // One write at a time, so two presses never land out of order.
  let inFlight = false

  const changed = () => options.onChange?.(pending !== null)
  const stopTimer = () => {
    if (timer !== null) clearTimer(timer)
    timer = null
  }

  const attempt = async (): Promise<void> => {
    stopTimer()
    const job = pending
    if (!job || inFlight) return
    inFlight = true
    let again = false
    try {
      await options.write(job.value)
      if (pending?.seq === job.seq) {
        pending = null
        failures = 0
        changed()
        options.onLanded?.(job.value)
      } else again = true
    } catch (error) {
      if (pending?.seq !== job.seq) again = true
      else if (!options.passing(error)) {
        pending = null
        failures = 0
        changed()
        options.onRefused?.(job.value, error)
      } else {
        if (failures === 0) options.onFirstFailure?.(job.value, error)
        failures++
        timer = setTimer(
          () => void attempt(),
          retryMs[Math.min(failures - 1, retryMs.length - 1)] ?? 8000,
        )
      }
    } finally {
      inFlight = false
    }
    // A newer press arrived while this one was on its way: it goes next.
    if (again) await attempt()
  }

  return {
    /** Writes `value`, in place of anything still waiting. Resolves once this try is over. */
    set(value: T) {
      const was = pending !== null
      pending = { value, seq: ++seq }
      failures = 0
      if (!was) changed()
      return attempt()
    },
    /** Try now, if anything waits (the connection is back). */
    flush() {
      if (pending && !inFlight) void attempt()
    },
    /** Forget what waits (the screen that asked is gone). */
    cancel() {
      stopTimer()
      if (pending) {
        pending = null
        changed()
      }
    },
    pending: () => pending?.value ?? null,
  }
}

/** A failure on the way rather than the server's answer: Apollo's server error, a fetch's, the socket's. */
export const passingFailure = (error: unknown): boolean => {
  if (!error || typeof error !== "object") return true
  const e = error as {
    networkError?: unknown
    graphQLErrors?: unknown[]
    name?: unknown
    message?: unknown
  }
  // Apollo 4 rejects with the error itself; the older `ApolloError` shape is still read.
  const answers = CombinedGraphQLErrors.is(error)
    ? error.errors
    : e.graphQLErrors
  if (Array.isArray(answers) && answers.length > 0) {
    // Hasura's own words for a server that could not be reached behind it.
    const text = JSON.stringify(answers)
    return /postgres|connection|timeout|unavailable/i.test(text)
  }
  const network =
    ServerError.is(error) || ServerParseError.is(error) ? error : e.networkError
  if (network) {
    const status = (network as { statusCode?: unknown }).statusCode
    return typeof status !== "number" || status >= 500 || status === 0
  }
  return (
    isConnectionLost(error) ||
    e.name === "TypeError" ||
    e.name === "TimeoutError" ||
    e.name === "AbortError" ||
    /fetch|network|timed? ?out|offline|load failed/i.test(String(e.message))
  )
}
