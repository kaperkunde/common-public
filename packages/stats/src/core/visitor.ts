import { createHmac } from "node:crypto"

/**
 * A pseudonymous visitor id from a client IP: 16 hex characters of an
 * HMAC-SHA256 over the UTC day and the address, keyed with the app's own
 * secret. The raw address is never kept, and the id means nothing outside its
 * day, so a range counts a returning visitor once per day.
 *
 * "" without a secret or an address: no id is better than a guessable one.
 */
export function visitorId(input: {
  secret: string | undefined
  ip: string | undefined
  at?: Date
}): string {
  const secret = input.secret?.trim()
  const ip = input.ip?.trim()
  if (!secret || !ip) return ""
  const day = (input.at ?? new Date()).toISOString().slice(0, 10)
  return createHmac("sha256", secret)
    .update(`${day}:${ip}`)
    .digest("hex")
    .slice(0, 16)
}
