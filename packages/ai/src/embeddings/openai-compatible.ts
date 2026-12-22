import { fail, ok } from "@kaperkunde/next-kit"

import { batchTexts } from "./batch"
import { createLru } from "./lru"
import { backoffMs, createRateGate, parseRetryAfter } from "./rate-gate"
import type {
  EmbedResult,
  EmbeddingErrorCode,
  EmbeddingInputType,
  EmbeddingUsage,
  EmbeddingsProvider,
} from "./types"
import { normalizeVector } from "./vectors"

export type OpenAICompatibleEmbeddingsOptions = {
  /** The API's base, e.g. `https://api.openai.com/v1`. */
  baseUrl: string
  /** Sent as a bearer token; leave out for a server that needs none. */
  apiKey?: string
  model: string
  /** Sent as `dimensions`; the answer must then have this length. */
  dimensions?: number
  /** Extra headers on every request; they win over the package's own. */
  headers?: Record<string, string>
  fetch?: typeof fetch
  /**
   * Also send the call's `inputType` as `input_type` (Voyage-style gateways).
   * Off by default: OpenAI refuses fields it does not know.
   */
  sendInputType?: boolean
  /** Texts per request. Default 1000. */
  maxBatchItems?: number
  /** Estimated tokens per request. Default 8000. */
  maxBatchTokens?: number
  /** Space requests to stay under this many a minute. Default: no pacing. */
  requestsPerMinute?: number
  /** Retries per request after a 429, a 5xx or a network failure. Default 2. */
  maxRetries?: number
  /** Per attempt. Default 20 s. */
  timeoutMs?: number
  /** How long one request may wait for its turn and retries. Default 45 s. */
  maxWaitMs?: number
  /** Vectors kept by text in memory. Default 0: no cache. */
  cacheSize?: number
  now?: () => number
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  random?: () => number
}

type Failure = {
  code: EmbeddingErrorCode
  message: string
  status?: number
  retryAfterMs?: number
}

type Batch =
  | { ok: true; vectors: Float32Array[]; tokens: number }
  | ({ ok: false } & Failure)

type ResponseBody = {
  data?: unknown
  usage?: { prompt_tokens?: unknown; total_tokens?: unknown }
}

/** Ends early, with the signal's reason, when the caller aborts. */
const realSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const stop = () => {
      clearTimeout(timer)
      reject(signal!.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop)
      resolve()
    }, ms)
    signal?.addEventListener("abort", stop, { once: true })
  })

/** The vectors of an answer in input order, or none if it is not one. */
const readVectors = (
  body: ResponseBody | null,
  count: number,
  dimensions: number | undefined,
): Float32Array[] | undefined => {
  const data = body?.data
  if (!Array.isArray(data) || data.length !== count) return undefined
  const vectors = new Array<Float32Array | undefined>(count)
  let length = dimensions
  for (const [position, item] of data.entries()) {
    const { index = position, embedding } = (item ?? {}) as {
      index?: unknown
      embedding?: unknown
    }
    if (
      typeof index !== "number" ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= count ||
      vectors[index] ||
      !Array.isArray(embedding) ||
      embedding.length === 0 ||
      !embedding.every((value) => Number.isFinite(value))
    ) {
      return undefined
    }
    length ??= embedding.length
    if (embedding.length !== length) return undefined
    vectors[index] = normalizeVector(embedding as number[])
  }
  return vectors as Float32Array[]
}

/**
 * `POST {baseUrl}/embeddings`, as OpenAI and the servers that speak it answer
 * it. Vectors come back unit length. Refusals, rate limits and server errors
 * are returned; a network failure or timeout that outlasts the retries, and an
 * abort, throw. The rate gate and cache belong to the returned provider, so
 * make one and keep it. Server only: it holds the key.
 */
export const openAICompatibleEmbeddings = (
  options: OpenAICompatibleEmbeddingsOptions,
): EmbeddingsProvider => {
  const {
    model,
    dimensions,
    sendInputType = false,
    maxBatchItems = 1000,
    maxBatchTokens = 8_000,
    maxRetries = 2,
    timeoutMs = 20_000,
    maxWaitMs = 45_000,
    now = Date.now,
    sleep = realSleep,
    random = Math.random,
  } = options
  // A base URL that does not parse is a bug in the app: throws here.
  const url = new URL(options.baseUrl)
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/embeddings`
  const headers = new Headers({ "content-type": "application/json" })
  if (options.apiKey) {
    headers.set("authorization", `Bearer ${options.apiKey}`)
  }
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    headers.set(name, value)
  }
  const gate = createRateGate({
    minIntervalMs: options.requestsPerMinute
      ? 60_000 / options.requestsPerMinute
      : 0,
    now,
    sleep,
  })
  const cache = createLru<Float32Array>(options.cacheSize ?? 0)

  const rateLimited = (): Batch => {
    const retryAfterMs = Math.max(0, gate.availableAt() - now())
    return {
      ok: false,
      code: "RATE_LIMITED",
      message: `The embeddings service is rate limited. Try again in ${Math.ceil(retryAfterMs / 1000)} s.`,
      status: 429,
      retryAfterMs,
    }
  }

  const send = async (
    input: string[],
    inputType: EmbeddingInputType,
    deadline: number,
    signal: AbortSignal | undefined,
  ): Promise<Batch> => {
    const body = JSON.stringify({
      model,
      input,
      ...(dimensions ? { dimensions } : {}),
      ...(sendInputType ? { input_type: inputType } : {}),
    })
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted()
      if (!(await gate.acquire(deadline, signal))) return rateLimited()
      signal?.throwIfAborted()
      const timeout = AbortSignal.timeout(timeoutMs)
      let response: Response
      let payload: ResponseBody | null = null
      try {
        response = await (options.fetch ?? fetch)(url.href, {
          method: "POST",
          headers: Object.fromEntries(headers),
          body,
          // The key and the texts go to the configured address only.
          redirect: "error",
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        })
        const text = await response.text()
        if (response.ok) {
          try {
            payload = JSON.parse(text) as ResponseBody
          } catch {
            // Answered below as a malformed response.
          }
        }
      } catch (error) {
        signal?.throwIfAborted()
        const pause = backoffMs(attempt, random)
        if (attempt >= maxRetries || now() + pause > deadline) throw error
        await sleep(pause, signal)
        continue
      }

      const { status } = response
      if (response.ok) {
        const vectors = readVectors(payload, input.length, dimensions)
        if (!vectors) {
          return {
            ok: false,
            code: "UNAVAILABLE",
            message:
              "The embeddings service sent an answer that cannot be used.",
            status,
          }
        }
        const tokens =
          payload?.usage?.total_tokens ?? payload?.usage?.prompt_tokens
        return {
          ok: true,
          vectors,
          tokens: typeof tokens === "number" ? tokens : 0,
        }
      }

      if (status === 429) {
        gate.cool(
          parseRetryAfter(response.headers.get("retry-after"), now()) ??
            backoffMs(attempt, random),
        )
        if (attempt >= maxRetries) return rateLimited()
        continue
      }

      // The answer's body is not repeated: it can quote the request.
      const failure: Batch = {
        ok: false,
        code:
          status === 401 || status === 403
            ? "UNAUTHORIZED"
            : status >= 500
              ? "UNAVAILABLE"
              : "INVALID",
        message: `The embeddings service answered ${status}.`,
        status,
      }
      if (status < 500) return failure
      const asked = parseRetryAfter(response.headers.get("retry-after"), now())
      const pause = asked ?? backoffMs(attempt, random)
      if (attempt >= maxRetries || now() + pause > deadline) {
        return { ...failure, retryAfterMs: asked }
      }
      await sleep(pause, signal)
    }
  }

  return {
    name: "openai-compatible",
    model,
    dimensions,
    embed: async (texts, call = {}): Promise<EmbedResult> => {
      call.signal?.throwIfAborted()
      const usage: EmbeddingUsage = { tokens: 0, requests: 0 }
      if (texts.some((text) => !text.trim())) {
        return {
          ...fail<EmbeddingErrorCode>(
            "INVALID",
            "Empty text has no embedding.",
          ),
          usage,
        }
      }
      const inputType = call.inputType ?? "document"
      // Without `input_type` both kinds get the same vector.
      const keyOf = (text: string) =>
        sendInputType ? `${inputType}\0${text}` : text
      const found = new Map<string, Float32Array>()
      const missing: string[] = []
      for (const text of new Set(texts)) {
        const cached = cache.get(keyOf(text))
        if (cached) found.set(text, cached)
        else missing.push(text)
      }

      for (const input of batchTexts(missing, maxBatchItems, maxBatchTokens)) {
        const deadline = Math.min(now() + maxWaitMs, call.deadline ?? Infinity)
        const batch = await send(input, inputType, deadline, call.signal)
        if (!batch.ok) {
          const { code, message, status, retryAfterMs } = batch
          return {
            ...fail<EmbeddingErrorCode>(code, message, {
              status,
              retryAfterMs,
            }),
            usage,
          }
        }
        usage.tokens += batch.tokens
        usage.requests += 1
        input.forEach((text, index) => {
          const vector = batch.vectors[index]!
          found.set(text, vector)
          cache.set(keyOf(text), vector)
        })
      }

      // Copies: a caller changing a vector must not change the cached one.
      return ok({
        embeddings: texts.map((text) => found.get(text)!.slice()),
        usage,
      })
    },
  }
}
