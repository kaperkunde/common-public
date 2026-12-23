# @kaperkunde/auth

Better Auth as the OAuth 2.1 authorization server for an app's MCP
connector, plus the rules and words the sign-in forms share.

| Import                    | What it gives                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@kaperkunde/auth/preset` | `mcpAuthPreset({ urls, scopes })` to spread into `betterAuth({…})`: jwt (its `/token` closed, no set-auth-jwt header), mcp (code + refresh only, open registration, an hour's access token), cimd, and the production rate limit with room for the OAuth endpoints. `discoveryRoute(auth.handler)` for the root `.well-known` routes                                                                                                                                            |
| `@kaperkunde/auth/forms`  | The form helpers alone, safe in a client component: `validatePassword`, `withResetPasswordEmail`, `authErrorMessage`, `oauthRedirectFrom`, `RESET_PASSWORD_EMAIL_PARAM`, `UNEXPECTED_ERROR`                                                                                                                                                                                                                                                                                     |
| `@kaperkunde/auth`        | `mcpUrls` (issuer, resource, JWKS over loopback, resource metadata); `parseScopeList`, `effectiveScopes` (token ∩ live consent, null once disconnected); `bearerChallenge`, `mcpAuthError`, `withCors`, `bearerTokenFrom`, `calledToolNames`; `hashOpaqueToken` + `opaqueTokenClaims` (refuses revoked, expired, DPoP-bound, disabled-client, expired-session and other-resource tokens); `validatePassword`, `withResetPasswordEmail`, `authErrorMessage`, `oauthRedirectFrom` |

Clients that identify with a metadata document (Claude) are looked up in two
budgets per process. Clients not stored yet share Better Auth's (120 fetches a
minute, 16 at a time). A client already stored is re-checked on its own
origin's (30 a minute, 4 at a time), so a flood of made-up client ids can not
keep it from reconnecting. DNS lookups are shared by the whole process, so when
those leave no capacity for the re-check, a stored client is used as it is
until an hour after its last check. The cost is that a changed or withdrawn
document can stay in use for up to that hour during a flood; one already found
gone or invalid does not come back. A flood of hanging lookups that lasts
longer, or a client that has never connected to the app before, can still mean
a refusal.

The app keeps what is its own: the database adapter, its hooks, the scope
names and their descriptions, and the lookups (`oauthConsent`,
`oauthAccessToken`) through its own client, whose rows these functions judge.
