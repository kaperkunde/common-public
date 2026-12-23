/** Backoff without a Retry-After: 1 s, 2 s, 4 s … */
const BACKOFF_BASE_MS = 1_000
const BACKOFF_MAX_MS = 60_000

/** Exponential backoff with up to a quarter of jitter; `attempt` from 0. */
export const backoffMs = (attempt: number, random: () => number): number =>
  Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** attempt) *
  (1 + random() * 0.25)

/** A Retry-After header (seconds or an HTTP date) in milliseconds. */
export const parseRetryAfter = (
  value: string | null,
  now: number,
): number | undefined => {
  if (!value?.trim()) return undefined
  const seconds = Number(value)
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000)
  const date = Date.parse(value)
  return Number.isNaN(date) ? undefined : Math.max(0, date - now)
}

/**
 * Paces the requests of one provider and holds them all back after a 429, so
 * concurrent calls share one budget and one cooldown.
 */
export const createRateGate = (options: {
  minIntervalMs: number
  now: () => number
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>
}) => {
  const { minIntervalMs, now, sleep } = options
  let nextSlot = 0
  let cooldownUntil = 0
  const availableAt = () => Math.max(now(), nextSlot, cooldownUntil)
  return {
    availableAt,
    /** Holds every request back for this long. */
    cool: (ms: number) => {
      cooldownUntil = Math.max(cooldownUntil, now() + ms)
    },
    /**
     * Waits for this caller's turn. False, without waiting, when it would
     * have to wait past `deadline`; a turn that is free now is always given.
     */
    acquire: async (
      deadline: number,
      signal?: AbortSignal,
    ): Promise<boolean> => {
      for (;;) {
        const startAt = availableAt()
        const wait = startAt - now()
        if (wait <= 0) {
          nextSlot = startAt + minIntervalMs
          return true
        }
        if (startAt > deadline) return false
        await sleep(wait, signal)
      }
    },
  }
}
