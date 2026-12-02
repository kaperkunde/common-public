---
"@kaperkunde/tokens": minor
---

The contract's waiting list and stable user ids: `WaitlistEntry` and its request, query and page types, `waitlist.accepted` (a `WebhookEvent`, in `WEBHOOK_EVENT_TYPES`), `grant.received`'s `data.waitlist` and `data.welcome`, and `RenameUserRequest`/`RenameUserResponse`. `createTokenCenter` gains `joinWaitlist`, `findWaitlistEntry`, `waitlistEntry`, `listWaitlist`, `importWaitlist` and `renameUser`. The stub implements the waiting list (join, list, import, open mode, default bonus, `/stub/waitlist/{mode,bonus,accept,reject}`) and renames with aliases. Additive: `CONTRACT_VERSION` stays 1.
