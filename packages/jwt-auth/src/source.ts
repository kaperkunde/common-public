import type { Result } from "@kaperkunde/next-kit"

import { signJwt, type AccessToken, type JwtOptions } from "./jwt"

export type TokenSource = {
  /**
   * A token that works now: the one at hand, or a new one shortly before that
   * runs out. Calls at the same time share one request.
   */
  token(options?: {
    /** Do not use the one at hand, as after the API answered 401 to it. */
    fresh?: boolean
  }): Promise<Result<AccessToken>>
}

export type RenewOptions = {
  /**
   * How long before its end a token is replaced: 60 s, but never more than
   * half its life.
   */
  renewBeforeSeconds?: number
}

/**
 * Keeps what `obtain` gives, in memory only. One without an end is not kept.
 * The key and the token are out of sight of whoever logs the source.
 */
export function createTokenSource(
  obtain: () => Promise<Result<AccessToken>>,
  { renewBeforeSeconds = 60 }: RenewOptions = {},
): TokenSource {
  let kept:
    | { answer: Result<AccessToken>; renewAt: number; expiresAt: number }
    | undefined
  let pending: Promise<Result<AccessToken>> | undefined

  const renew = async () => {
    const asked = Date.now()
    const answer = await obtain()
    if (!answer.ok) return answer
    const { expiresAt } = answer
    kept =
      expiresAt === null
        ? undefined
        : {
            answer,
            expiresAt,
            renewAt:
              expiresAt -
              Math.min(renewBeforeSeconds * 1000, (expiresAt - asked) / 2),
          }
    return answer
  }

  return {
    async token({ fresh = false } = {}) {
      if (fresh) kept = undefined
      else if (kept && Date.now() < kept.renewAt) return kept.answer
      pending ??= renew().finally(() => {
        pending = undefined
      })
      const answer = await pending
      // It was early: while the API is out of reach, the old one still works.
      if (
        !answer.ok &&
        (answer.code === "UNAVAILABLE" || answer.code === "RATE_LIMITED") &&
        kept &&
        Date.now() < kept.expiresAt
      )
        return kept.answer
      return answer
    },
  }
}

/** For an API that takes the JWT itself as the bearer token. */
export function createJwtAuth(options: JwtOptions & RenewOptions): TokenSource {
  return createTokenSource(async () => signJwt(options), options)
}
