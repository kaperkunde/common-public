import type { Result } from "@kaperkunde/next-kit"

/** Sent to gateways that embed stored texts and searches differently. */
export type EmbeddingInputType = "document" | "query"

export type EmbedOptions = {
  /** Defaults to `document`. */
  inputType?: EmbeddingInputType
  /** Ends the call from outside; `embed` then throws the signal's reason. */
  signal?: AbortSignal
  /**
   * Epoch ms after which to stop waiting out rate limits and answer with the
   * failure instead.
   */
  deadline?: number
}

export type EmbeddingUsage = {
  /** Tokens the provider reported; 0 where it reports none. */
  tokens: number
  /** Requests the provider answered with vectors. */
  requests: number
}

export type EmbeddingErrorCode =
  "INVALID" | "UNAUTHORIZED" | "RATE_LIMITED" | "UNAVAILABLE"

/**
 * One unit-length vector per text, in input order. A failure still says what
 * the requests before it used.
 */
export type EmbedResult = Result<
  { embeddings: Float32Array[]; usage: EmbeddingUsage },
  EmbeddingErrorCode,
  { status: number; retryAfterMs: number; usage: EmbeddingUsage }
>

/** Text to vectors. Implementations differ in provider, never in this shape. */
export interface EmbeddingsProvider {
  readonly name: string
  /** Vectors of different models must not be compared: store this with them. */
  readonly model: string
  /** The vector length, where it was set. */
  readonly dimensions?: number
  embed(texts: readonly string[], options?: EmbedOptions): Promise<EmbedResult>
}
