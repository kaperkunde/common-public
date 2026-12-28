import { fail, ok, type BaseErrorCode } from "@kaperkunde/next-kit"

import { signJwt, type AccessToken, type JwtOptions } from "./jwt"
import {
  createTokenSource,
  type RenewOptions,
  type TokenSource,
} from "./source"

export type HttpOptions = {
  /** How long the request for a token may take. 15 s. */
  timeoutMs?: number
  /**
   * Bring your own fetch: for tests, or `publicFetch` of
   * `@kaperkunde/security/net` where a user typed the address.
   */
  fetch?: (url: string, init: RequestInit) => Promise<Response>
}

export type TokenRequest = {
  /** https, or http on this machine. */
  url: string
  headers?: Record<string, string>
  body?: string
}

export type ExchangeOptions = RenewOptions &
  HttpOptions & {
    jwt: JwtOptions
    /** The POST request that trades the JWT for a token. */
    request: (jwt: string) => TokenRequest
    /**
     * The token in the answer's JSON, `expiresAt` in milliseconds since the
     * epoch; null when there is none.
     */
    read: (body: Record<string, unknown>) => AccessToken | null
  }

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"])

const mayHoldSecrets = (raw: string) => {
  const url = URL.parse(raw)
  return (
    url !== null &&
    (url.protocol === "https:" ||
      (url.protocol === "http:" && LOOPBACK.has(url.hostname))) &&
    !url.username &&
    !url.password
  )
}

const FAILURES: Record<number, [BaseErrorCode, string]> = {
  400: ["INVALID", "The token request was refused"],
  401: ["UNAUTHORIZED", "The sign-in was refused"],
  403: ["FORBIDDEN", "The sign-in is not allowed"],
  404: ["NOT_FOUND", "There is nothing to sign in to at this address"],
  422: ["INVALID", "The token request was refused"],
  429: ["RATE_LIMITED", "Too many token requests"],
}

/** The error codes of RFC 6749. Any other text of an answer is not passed on. */
const OAUTH_ERRORS = [
  "invalid_request",
  "invalid_client",
  "invalid_grant",
  "unauthorized_client",
  "unsupported_grant_type",
  "invalid_scope",
]

const refusal = (response: Response, body: Record<string, unknown>) => {
  const { status, headers } = response
  const limited =
    status === 403 &&
    (headers.has("retry-after") || headers.get("x-ratelimit-remaining") === "0")
  const [code, message] = FAILURES[limited ? 429 : status] ?? [
    "UNAVAILABLE",
    "No token was given",
  ]
  const error = OAUTH_ERRORS.find((known) => known === body.error)
  return fail(
    error === "invalid_grant" || error === "invalid_client"
      ? "UNAUTHORIZED"
      : code,
    `${message} (${error ? `${status}, ${error}` : status}).`,
  )
}

const jsonObject = async (response: Response) => {
  const body: unknown = await response.json().catch(() => null)
  return (body && typeof body === "object" ? body : {}) as Record<
    string,
    unknown
  >
}

/**
 * For an API that trades the JWT for an access token in its own way. See
 * {@link createJwtBearerGrant} for the standard one. Nothing that was sent,
 * received or thrown on the way is in a failure's message.
 */
export function createTokenExchange(options: ExchangeOptions): TokenSource {
  const { jwt, request, read, timeoutMs = 15_000 } = options
  return createTokenSource(async () => {
    const signed = signJwt(jwt)
    if (!signed.ok) return signed
    const { url, headers, body } = request(signed.token)
    if (!mayHoldSecrets(url))
      return fail("INVALID", "The address to get a token from is not https.")

    let response: Response
    try {
      response = await (options.fetch ?? fetch)(url, {
        method: "POST",
        headers: { accept: "application/json", ...headers },
        body,
        // Followed, a redirect could take the JWT to another host.
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch {
      return fail(
        "UNAVAILABLE",
        "The address to get a token from did not answer.",
      )
    }
    const answer = await jsonObject(response)
    if (!response.ok) return refusal(response, answer)
    const token = read(answer)
    // What no header can carry would come back in the error of the next fetch.
    if (
      !token ||
      typeof token.token !== "string" ||
      !/^[\x21-\x7e]+$/.test(token.token) ||
      Number.isNaN(token.expiresAt)
    )
      return fail(
        "UNAVAILABLE",
        "The answer to the token request has no token.",
      )
    return ok(token)
  }, options)
}

export type JwtBearerGrantOptions = Omit<JwtOptions, "audience"> &
  RenewOptions &
  HttpOptions & {
    /** The authorization server's token endpoint. */
    tokenUrl: string
    /** `aud`. The token endpoint. */
    audience?: JwtOptions["audience"]
    /** Sent beside the JWT. Google wants it as a claim instead. */
    scope?: string
  }

/** The JWT bearer grant of RFC 7523, as Google's service accounts use it. */
export function createJwtBearerGrant(
  options: JwtBearerGrantOptions,
): TokenSource {
  const { tokenUrl, scope, audience = tokenUrl } = options
  return createTokenExchange({
    ...options,
    jwt: { ...options, audience },
    request: (assertion) => ({
      url: tokenUrl,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
        ...(scope !== undefined && { scope }),
      }).toString(),
    }),
    read: ({ access_token, token_type, expires_in }) => {
      if (typeof access_token !== "string") return null
      // One of another type (DPoP, say) does not work as a bearer token.
      if (
        token_type !== undefined &&
        String(token_type).toLowerCase() !== "bearer"
      )
        return null
      const seconds = Number(expires_in ?? NaN)
      return {
        token: access_token,
        expiresAt: Number.isFinite(seconds)
          ? Date.now() + seconds * 1000
          : null,
      }
    },
  })
}
