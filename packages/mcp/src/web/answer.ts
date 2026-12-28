import { describeFetchError, NotPublicError } from "@kaperkunde/security/net"

/** What a search or a page came to: the value, or why there is none. */
export type WebAnswer<T> =
  | { ok: true; value: T }
  | {
      ok: false
      reason:
        "unauthorized" | "throttled" | "unreachable" | "bad_answer" | "refused"
      message: string
      retryAfterMs?: number
    }

export type WebFailure = Extract<WebAnswer<never>, { ok: false }>

/**
 * Makes one request. It must not follow redirects: a 3xx is handed back, so
 * the caller's own rules decide where it may lead.
 */
export type Send = (
  url: string,
  init: {
    method: string
    headers: Record<string, string>
    body?: string
    signal: AbortSignal
    redirect: "manual"
  },
) => Promise<Response>

export function failure(
  reason: WebFailure["reason"],
  message: string,
  retryAfterMs?: number,
): WebFailure {
  return {
    ok: false,
    reason,
    message,
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
  }
}

function retryAfter(headers: Headers, now = Date.now()): number | undefined {
  const value = headers.get("retry-after")?.trim()

  if (!value) return undefined
  if (/^\d+$/.test(value)) return Number(value) * 1000

  const at = Date.parse(value)

  return Number.isNaN(at) ? undefined : Math.max(0, at - now)
}

/** Why a status that is not a success is no answer. */
export function statusFailure(response: Response, who: string): WebFailure {
  const { status } = response
  const wait = retryAfter(response.headers)

  if (status === 429 || (status === 503 && wait !== undefined)) {
    return failure(
      "throttled",
      `${who} says there have been too many requests (HTTP ${status}).`,
      wait,
    )
  }

  return failure(
    status === 401 ? "unauthorized" : status >= 500 ? "unreachable" : "refused",
    `${who} answered HTTP ${status}.`,
  )
}

/** Why a request or the reading of its body threw. */
export function thrownFailure(
  error: unknown,
  who: string,
  timeoutMs: number,
): WebFailure {
  return error instanceof NotPublicError
    ? failure("refused", `${who} is not a public address.`)
    : failure(
        "unreachable",
        `${who} could not be reached: ${describeFetchError(error, timeoutMs)}.`,
      )
}

/** Leaves a body that will not be read. */
export async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => {})
}
