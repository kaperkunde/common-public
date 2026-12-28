# @kaperkunde/jwt-auth

## 0.1.0

### Minor Changes

- 5452869: New package: sign in to APIs with a short-lived JWT made with a private key (ES256, RS256). The JWT is the bearer token itself, or is traded for an access token (RFC 7523, or a way of the API's own). Tokens are reused and replaced shortly before they run out. Ready-made settings for App Store Connect and for GitHub Apps. Failures are returned, and never hold a key or a token.
