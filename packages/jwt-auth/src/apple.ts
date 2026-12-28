import { createJwtAuth, type RenewOptions, type TokenSource } from "./source"

export type AppStoreConnectOptions = RenewOptions & {
  /** The key's id, as App Store Connect shows it beside the key. */
  keyId: string
  /** The text of the .p8 file. */
  privateKey: string
  /** The only requests the token is for, as `GET /v1/apps`. Any, when left out. */
  scope?: readonly string[]
} & (
    | {
        /** Of the team whose key it is. */
        issuerId: string
      }
    | {
        /** The key is one person's own, which has no issuer. */
        individual: true
      }
  )

/** Apple's App Store Connect API. The JWT is the bearer token. */
export function appStoreConnectAuth(
  options: AppStoreConnectOptions,
): TokenSource {
  const { keyId, privateKey, scope, renewBeforeSeconds } = options
  return createJwtAuth({
    algorithm: "ES256",
    privateKey,
    keyId,
    ...("individual" in options
      ? { subject: "user" }
      : // Without one, "" is refused here instead of by Apple.
        { issuer: options.issuerId ?? "" }),
    audience: "appstoreconnect-v1",
    // Apple takes 20 minutes at most.
    lifetimeSeconds: 15 * 60,
    backdateSeconds: 60,
    claims: scope && { scope },
    renewBeforeSeconds,
  })
}
