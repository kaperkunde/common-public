/**
 * What a backend (and the rules above it) throws for a failure the caller
 * can act on. Every door (MCP, HTTP, ACP) answers each with its message
 * and its code (ERROR_CODES); anything else thrown is a bug or an unknown
 * failure, and its text is never shown.
 *
 * The seam throws rather than returning a Result because what fails here
 * is a call on its way through a remote service, and the doors turn these
 * into answers in one place each (errorOf).
 */

/** The codes every door answers with, under `gg.pcp/error`. */
export const ERROR_CODES = [
  /** The arguments fit the schema but not the call; nothing was done. */
  "refused",
  /** The provider has no such capability, or cannot honour that argument. */
  "unsupported",
  /** No session (or request) of that id. */
  "not_found",
  /** The provider is signed out, or its model gateway refuses its key. */
  "signed_out",
  /** The provider, or what is behind it, could not do it. */
  "backend",
  /** A fault in the server itself; its words stay there. */
  "internal",
] as const
export type ErrorCode = (typeof ERROR_CODES)[number]

/** A refusal the caller can act on: its message is the answer. */
export class Refusal extends Error {
  override name = "Refusal"
  readonly code: ErrorCode = "refused"
}

/** No session of that id (or the prompt or request it names is gone). */
export class NotFound extends Refusal {
  override name = "NotFound"
  override readonly code: ErrorCode = "not_found"
}

/**
 * The provider cannot do this: a capability it lacks, or an argument it
 * cannot honour. Never answered with an approximation instead.
 */
export class Unsupported extends Refusal {
  override name = "Unsupported"
  override readonly code: ErrorCode = "unsupported"
  /** The capability that would be needed, when there is one. */
  readonly capability: string | undefined
  constructor(message: string, capability?: string) {
    super(message)
    this.capability = capability
  }
}

/**
 * The backend, or what is behind it, could not do what was asked. Its
 * message is the answer, and it is logged under `event`.
 */
export class BackendFailure extends Error {
  override name = "BackendFailure"
  readonly code: ErrorCode = "backend"
  /** The log line's event. */
  readonly event: string = "tool_backend_error"
  /** The status the service behind the backend answered, for the log. */
  readonly status?: number
  constructor(message: string, status?: number) {
    super(message)
    if (status !== undefined) this.status = status
  }
}

/**
 * The backend is signed out (or its model gateway refuses its key), so
 * nothing reaches the sessions until its owner fixes that. It may give
 * the address of its own page for it.
 */
export class SignedOut extends BackendFailure {
  override name = "SignedOut"
  override readonly code: ErrorCode = "signed_out"
  override readonly event: string = "signed_out"
  readonly link: string | undefined
  constructor(message: string, link?: string) {
    super(message)
    this.link = link
  }
}

/** A thrown error as a door answers it, or undefined for a fault. */
export function errorOf(
  error: unknown,
): { code: ErrorCode; message: string } | undefined {
  const known =
    error instanceof Refusal || error instanceof BackendFailure
      ? { code: error.code, message: error.message }
      : undefined
  const started = startedBy(error)
  if (!started) return known
  // A start that failed once a session may exist: said first, so that
  // nobody starts it again (rule 3 of the spec).
  const why = known?.message ?? "it failed after that"
  return {
    code: known?.code ?? "backend",
    message: started.sessionId
      ? `Session ${started.sessionId} started (${why}). Do not start it again: read it with session_status.`
      : `A session may have started (${why}). Do not start it again: look for it in list_sessions.`,
  }
}

/** The session a failed start made, or may have made (null: no id known). */
export type StartedSession = { sessionId: string | null }

const startedSessions = new WeakMap<object, StartedSession>()

/**
 * Marks what `backend.start` throws once a session may exist, so that the
 * same request never starts a second one. The error itself is unchanged.
 */
export function markStarted<T>(error: T, sessionId: string | null): T {
  if (typeof error === "object" && error !== null)
    startedSessions.set(error, { sessionId })
  return error
}

export function startedBy(error: unknown): StartedSession | undefined {
  return typeof error === "object" && error !== null
    ? startedSessions.get(error)
    : undefined
}
