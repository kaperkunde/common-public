import { createPrivateKey, sign, type KeyObject } from "node:crypto"

import { fail, ok, type Result } from "@kaperkunde/next-kit"

/** A token and when it stops working, in milliseconds since the epoch. */
export type AccessToken = {
  token: string
  /** Null: whoever gave it did not say. */
  expiresAt: number | null
}

export type JwtOptions = {
  /** ES256: a P-256 key (Apple's .p8). RS256: an RSA key of 2048 bits or more. */
  algorithm: "ES256" | "RS256"
  /** The private key as PEM text, PKCS#8 or older, without a passphrase. */
  privateKey: string
  /** `kid` in the header. */
  keyId?: string
  /** `iss` */
  issuer?: string
  /** `sub` */
  subject?: string
  /** `aud` */
  audience?: string | readonly string[]
  /** From `iat` to `exp`, so what an API's limit is about. 600. */
  lifetimeSeconds?: number
  /**
   * How far in the past `iat` is, for an API whose clock is behind. It is part
   * of the lifetime. 0.
   */
  backdateSeconds?: number
  /** More claims. The options above, `iat` and `exp` win over these. */
  claims?: Readonly<Record<string, unknown>>
}

const encode = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url")

const readKey = (
  algorithm: JwtOptions["algorithm"],
  pem: string,
): Result<{ key: KeyObject }> => {
  let key: KeyObject
  try {
    key = createPrivateKey(pem)
  } catch {
    // What was thrown is left out: it is about the key.
    return fail("INVALID", "The private key cannot be read.", {
      field: "privateKey",
    })
  }
  const details = key.asymmetricKeyDetails
  const fits =
    algorithm === "ES256"
      ? key.asymmetricKeyType === "ec" && details?.namedCurve === "prime256v1"
      : algorithm === "RS256" &&
        key.asymmetricKeyType === "rsa" &&
        (details?.modulusLength ?? 0) >= 2048
  return fits
    ? ok({ key })
    : fail("INVALID", `The private key is not one for ${algorithm}.`, {
        field: "privateKey",
      })
}

/** Makes one JWT. A key or setting that cannot work is returned as INVALID. */
export function signJwt(
  options: JwtOptions,
): Result<{ token: string; expiresAt: number }> {
  const { algorithm, lifetimeSeconds = 600, backdateSeconds = 0 } = options
  // An unset environment variable often arrives as "".
  for (const field of ["keyId", "issuer", "subject", "audience"] as const) {
    const value = options[field]
    if (value !== undefined && value.length === 0)
      return fail("INVALID", `The JWT's ${field} is empty.`, { field })
  }
  if (!Number.isSafeInteger(backdateSeconds) || backdateSeconds < 0)
    return fail(
      "INVALID",
      "backdateSeconds is not a whole number of seconds.",
      {
        field: "backdateSeconds",
      },
    )
  if (
    !Number.isSafeInteger(lifetimeSeconds) ||
    lifetimeSeconds <= backdateSeconds
  )
    return fail(
      "INVALID",
      "lifetimeSeconds is not a whole number of seconds above backdateSeconds.",
      { field: "lifetimeSeconds" },
    )
  const read = readKey(algorithm, options.privateKey)
  if (!read.ok) return read

  const { keyId, issuer, subject, audience } = options
  const iat = Math.floor(Date.now() / 1000) - backdateSeconds
  const exp = iat + lifetimeSeconds
  const header = {
    alg: algorithm,
    typ: "JWT",
    ...(keyId !== undefined && { kid: keyId }),
  }
  const payload = {
    ...options.claims,
    ...(issuer !== undefined && { iss: issuer }),
    ...(subject !== undefined && { sub: subject }),
    ...(audience !== undefined && { aud: audience }),
    iat,
    exp,
  }
  const unsigned = `${encode(header)}.${encode(payload)}`
  const signature = sign("sha256", Buffer.from(unsigned), {
    key: read.key,
    // A JWT holds the two numbers of an ES256 signature as they are, not as DER.
    dsaEncoding: "ieee-p1363",
  }).toString("base64url")
  return ok({ token: `${unsigned}.${signature}`, expiresAt: exp * 1000 })
}
