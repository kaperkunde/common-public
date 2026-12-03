---
"@kaperkunde/tokens": minor
---

`createTokenCenter` gains `deleteWaitlistEntry({ entryId } | { externalId } | { email })`, the client for `DELETE /api/v1/waitlist/{entryId}` and `DELETE /api/v1/waitlist?externalId=|email=` (contract CHANGES 53): it forgets the app's own waiting-list entry and its bonus rows, never the wallet, grants or money history, and throws a `TokenCenterError` with status 404 when there is none. The stub implements both routes. Additive: `CONTRACT_VERSION` stays 1.
