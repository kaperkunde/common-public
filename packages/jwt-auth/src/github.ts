import { createTokenExchange, type HttpOptions } from "./exchange"
import type { JwtOptions } from "./jwt"
import { createJwtAuth, type RenewOptions, type TokenSource } from "./source"

export type GithubAppOptions = RenewOptions & {
  /** The App's client id, or its app id. */
  appId: string
  /** The text of the .pem file. */
  privateKey: string
}

const appJwt = ({ appId, privateKey }: GithubAppOptions): JwtOptions => ({
  algorithm: "RS256",
  privateKey,
  issuer: appId,
  // GitHub takes an end at most 10 minutes from now, and advises the minute back.
  lifetimeSeconds: 10 * 60,
  backdateSeconds: 60,
})

/** As the App itself: the calls under `/app`. The JWT is the bearer token. */
export function githubAppAuth(options: GithubAppOptions): TokenSource {
  return createJwtAuth({
    ...appJwt(options),
    renewBeforeSeconds: options.renewBeforeSeconds,
  })
}

export type GithubInstallationOptions = GithubAppOptions &
  HttpOptions & {
    installationId: string | number
    /** The API's root. GitHub Enterprise Server's is `https://<host>/api/v3`. */
    apiUrl?: string
    /** Only these repositories, by name without the owner. All, when left out. */
    repositories?: readonly string[]
    /** Only these permissions, as `{ contents: "read" }`. All, when left out. */
    permissions?: Readonly<Record<string, string>>
  }

/** As one installation of the App: the JWT is traded for its access token. */
export function githubInstallationAuth(
  options: GithubInstallationOptions,
): TokenSource {
  const {
    installationId,
    apiUrl = "https://api.github.com",
    repositories,
    permissions,
  } = options
  const path = `/app/installations/${encodeURIComponent(installationId)}/access_tokens`
  return createTokenExchange({
    renewBeforeSeconds: options.renewBeforeSeconds,
    timeoutMs: options.timeoutMs,
    fetch: options.fetch,
    jwt: appJwt(options),
    request: (jwt) => ({
      url: `${apiUrl.replace(/\/+$/, "")}${path}`,
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${jwt}`,
        "content-type": "application/json",
        // GitHub refuses a request without one.
        "user-agent": "kaperkunde-jwt-auth",
      },
      body: JSON.stringify({ repositories, permissions }),
    }),
    read: ({ token, expires_at }) =>
      typeof token === "string"
        ? { token, expiresAt: Date.parse(String(expires_at)) }
        : null,
  })
}
