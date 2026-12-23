/**
 * Asking again through a deploy. A request that reached the app while it restarted gets a bare
 * gateway error, which a screen must not take as a refusal. A network failure (status 0) or a 5xx
 * is asked again with backoff; only a real answer (signed out, forbidden) is returned.
 */

/** A server restarting (a deploy) or a dropped network: worth asking again, not a refusal. */
export const isPassingStatus = (status: number): boolean =>
  status === 0 || status >= 500

export const PATIENT_RETRY_MS: readonly number[] = [
  2_000, 5_000, 10_000, 20_000, 30_000,
]

export type PatientOptions = {
  /** The pauses between tries; the last repeats. */
  retryMs?: readonly number[]
  /** Stops asking: resolves with the last result. */
  signal?: AbortSignal
  wait?: (ms: number) => Promise<void>
}

/**
 * Calls `attempt` until it succeeds (`isDone`) or answers with something that is not passing.
 * `attempt` returns the answer with its HTTP status (0 when the request itself failed); a thrown
 * error counts as status 0.
 */
export const retryWhilePassing = async <T extends { status?: number }>(
  attempt: () => Promise<T>,
  isDone: (result: T) => boolean,
  options: PatientOptions = {},
): Promise<T> => {
  const retryMs = options.retryMs ?? PATIENT_RETRY_MS
  const wait =
    options.wait ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)))
  for (let tries = 0; ; tries++) {
    const result = await attempt().catch((): T => ({ status: 0 }) as T)
    if (isDone(result) || !isPassingStatus(result.status ?? 0)) return result
    if (options.signal?.aborted) return result
    await wait(retryMs[Math.min(tries, retryMs.length - 1)] ?? 30_000)
  }
}
