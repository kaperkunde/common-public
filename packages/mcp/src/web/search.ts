import {
  publicFetch,
  readCapped,
  NotPublicError,
} from "@kaperkunde/security/net"

import {
  discard,
  failure,
  statusFailure,
  thrownFailure,
  type Send,
  type WebAnswer,
} from "./answer"
import {
  WEB_SEARCH_CACHE_MAX,
  WEB_SEARCH_CACHE_TTL_MS,
  WEB_SEARCH_MAX_RESPONSE_BYTES,
  WEB_SEARCH_TIMEOUT_MS,
} from "./limits"
import {
  buildRequest,
  readResults,
  type SearchParams,
  type SearchProvider,
  type SearchResult,
} from "./providers"

export const publicSend: Send = (url, init) => publicFetch(url, init)

/** Shorter values would mangle ordinary text more often than they protect. */
const MIN_REDACTED_LENGTH = 4

function redactor(key: string | undefined): (text: string) => string {
  if (!key || key.length < MIN_REDACTED_LENGTH) return (text) => text

  const forms = [...new Set([key, encodeURIComponent(key)])]

  return (text) =>
    forms.reduce((out, form) => out.split(form).join("[redacted]"), text)
}

export type WebSearchOptions = {
  provider: SearchProvider
  /** Needed by every provider but a SearXNG of your own. */
  apiKey?: string
  /** The address of a SearXNG of your own. */
  base?: string
  /**
   * Default: publicFetch, which reaches public addresses only. A SearXNG on a
   * private network needs its own.
   */
  send?: Send
  timeoutMs?: number
  /** How long an answer is kept in memory; 0 keeps none. */
  cacheMs?: number
}

/**
 * A search ready to ask: one request to the provider, its answer bounded and
 * read as untrusted input, the key kept out of everything that comes back.
 * Failures are answered, not thrown, and never cached; the caller's own abort
 * throws.
 */
export function createWebSearch({
  provider,
  apiKey,
  base,
  send = publicSend,
  timeoutMs = WEB_SEARCH_TIMEOUT_MS,
  cacheMs = WEB_SEARCH_CACHE_TTL_MS,
}: WebSearchOptions) {
  if (provider === "searxng" ? !base : !apiKey) {
    throw new Error(
      `${provider} needs ${provider === "searxng" ? "a base address" : "an API key"}.`,
    )
  }

  const scrub = redactor(apiKey)
  const cache = new Map<string, { at: number; results: SearchResult[] }>()

  async function ask(
    params: SearchParams,
    signal: AbortSignal | undefined,
  ): Promise<WebAnswer<SearchResult[]>> {
    const request = buildRequest(provider, params, { base })
    const timeout = AbortSignal.timeout(timeoutMs)
    let response: Response
    let bytes: Buffer
    let truncated: boolean

    try {
      response = await send(request.url, {
        method: request.method,
        headers: {
          Accept: "application/json",
          ...(request.body ? { "Content-Type": "application/json" } : {}),
          ...(apiKey
            ? { [request.auth.header]: `${request.auth.prefix}${apiKey}` }
            : {}),
        },
        ...(request.body ? { body: request.body } : {}),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        redirect: "manual",
      })

      if (response.status < 200 || response.status >= 300) {
        await discard(response)

        // A 403 from a search API is the key being refused.
        return response.status === 401 || response.status === 403
          ? failure(
              "unauthorized",
              `${provider} refused the API key (HTTP ${response.status}).`,
            )
          : statusFailure(response, provider)
      }

      ;({ bytes, truncated } = await readCapped(
        response,
        WEB_SEARCH_MAX_RESPONSE_BYTES,
      ))
    } catch (error) {
      if (signal?.aborted) throw error

      const failed = thrownFailure(error, provider, timeoutMs)

      // An error's words can quote what was sent.
      return error instanceof NotPublicError
        ? failed
        : { ...failed, message: scrub(failed.message) }
    }

    if (truncated) {
      return failure("bad_answer", `${provider}'s answer is too long.`)
    }

    let body: unknown

    try {
      body = JSON.parse(bytes.toString("utf8"))
    } catch {
      return failure("bad_answer", `${provider} did not answer JSON.`)
    }

    const results = readResults(provider, body, params.limit)

    if (!results) {
      return failure(
        "bad_answer",
        `${provider} did not answer with search results.`,
      )
    }

    return {
      ok: true,
      value: results.map((row) => ({
        title: scrub(row.title),
        url: scrub(row.url),
        snippet: scrub(row.snippet),
        ...(row.published ? { published: scrub(row.published) } : {}),
      })),
    }
  }

  return {
    async search(
      params: SearchParams,
      signal?: AbortSignal,
    ): Promise<WebAnswer<SearchResult[]>> {
      signal?.throwIfAborted()

      const key = JSON.stringify([
        params.query,
        params.limit,
        params.region,
        params.language,
        params.freshness,
      ])
      const kept = cache.get(key)

      if (kept && Date.now() - kept.at < cacheMs) {
        return { ok: true, value: structuredClone(kept.results) }
      }

      cache.delete(key)

      const answer = await ask(params, signal)

      if (answer.ok && cacheMs > 0) {
        cache.set(key, { at: Date.now(), results: answer.value })

        // Insertion order is age: the oldest go first.
        for (const old of cache.keys()) {
          if (cache.size <= WEB_SEARCH_CACHE_MAX) break
          cache.delete(old)
        }

        return { ok: true, value: structuredClone(answer.value) }
      }

      return answer
    },
  }
}
