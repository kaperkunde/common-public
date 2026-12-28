# @kaperkunde/jwt-auth

Signs in to APIs that want a short-lived JWT made with your private key. The
JWT is either the bearer token itself or traded for an access token. Tokens are
kept in memory, reused, and replaced shortly before they run out. Server side
only: it holds a private key.

```ts
import { appStoreConnectAuth } from "@kaperkunde/jwt-auth"

// Once, not per request: the token is kept in here.
const apple = appStoreConnectAuth({ keyId, issuerId, privateKey })

const auth = await apple.token()
if (!auth.ok) return auth
await fetch("https://api.appstoreconnect.apple.com/v1/apps", {
  headers: { authorization: `Bearer ${auth.token}` },
})
```

| Export                   | For                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------- |
| `appStoreConnectAuth`    | App Store Connect, with a team's key (`issuerId`) or a person's own (`individual: true`)    |
| `githubAppAuth`          | GitHub's calls under `/app`, as the App itself                                              |
| `githubInstallationAuth` | Everything else at GitHub, as one installation; `apiUrl` for GitHub Enterprise Server       |
| `createJwtAuth`          | Any other API that takes the JWT itself                                                     |
| `createJwtBearerGrant`   | Any OAuth server with the JWT bearer grant of RFC 7523                                      |
| `createTokenExchange`    | An API that trades the JWT in a way of its own: you say what to send and where the token is |
| `createTokenSource`      | Only the keeping and replacing, for a token you get some other way                          |
| `signJwt`                | One JWT, ES256 or RS256                                                                     |

All but `signJwt` return a source with one function, `token()`. After the API
answered 401, `token({ fresh: true })` gets a new one. While the token server is
out of reach or limiting requests, the old token is used until it really ends.

A Google service account, and Snowflake:

```ts
const google = createJwtBearerGrant({
  algorithm: "RS256",
  privateKey: account.private_key,
  keyId: account.private_key_id,
  issuer: account.client_email,
  tokenUrl: "https://oauth2.googleapis.com/token",
  // Google reads the scope from the JWT.
  claims: { scope: "https://www.googleapis.com/auth/devstorage.read_only" },
})

const snowflake = createJwtAuth({
  algorithm: "RS256",
  privateKey,
  issuer: `${ACCOUNT}.${USER}.SHA256:${publicKeyFingerprint}`,
  subject: `${ACCOUNT}.${USER}`,
  lifetimeSeconds: 3600,
})
```

## Failures and secrets

A failure is returned as a `Result`: `INVALID` for a key or setting that cannot
work, `UNAUTHORIZED` or `FORBIDDEN` for a refusal, `RATE_LIMITED`, or
`UNAVAILABLE`. Nothing here logs. A failure's message never holds the key, a
token, the words of the answer or what `fetch` threw: only the status and
OAuth's own error codes. The result of `token()` does hold the token, so do not
log that.

A JWT is sent to https addresses only, or to this machine, and a redirect is not
followed. Where a user typed the address, pass `publicFetch` of
`@kaperkunde/security/net` as `fetch`.
