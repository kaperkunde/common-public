---
"@kaperkunde/waitlist": minor
---

`waitlist.forget({ externalId } | { entryId })` asks the center to delete a person's waiting-list entry (call it when their account is deleted): it answers `"deleted"`, `"absent"` (the center has none, or none is configured: done) or `"unreachable"` (worth retrying), and never throws. `WaitlistCenter` now includes `deleteWaitlistEntry`, so the peer range for `@kaperkunde/tokens` is `>=0.5.0`.
