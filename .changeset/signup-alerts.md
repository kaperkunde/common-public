---
"@kaperkunde/tokens": minor
"@kaperkunde/waitlist": minor
---

Sign-up alerts from the app. A Token Center app that has opted in (`signupMail`) gets the admin's sign-up notice as a webhook and mails its own admins in its own brand.

`@kaperkunde/tokens`: the `waitlist.joined` and `waitlist.digest` events (in `WebhookEvent` and `WEBHOOK_EVENT_TYPES`), `TOKEN_HEADERS.handled` (`token-handled`, a response header), and `webhookRoute` answers `token-handled: 1` when a handler for the type ran and returned (never for an unknown type, a type with no handler or a 500). The stub sends both events: `POST /stub/waitlist/mode {"signupMail":true}` for a join, `POST /stub/waitlist/alert` on demand.

`@kaperkunde/waitlist`: `signupAlertEmail` and `signupDigestEmail` in `@kaperkunde/waitlist/emails`, and `signupAlertHandlers` in `@kaperkunde/waitlist/server` to spread into `webhookRoute`'s handlers. It mails every address `to()` returns, throws when there is none or a send fails (the center retries, then falls back to its own mail), and sends nothing for an event id it already handled.

Migration: an app takes both packages together (`@kaperkunde/waitlist` now needs `@kaperkunde/tokens` >=0.7.0), spreads `signupAlertHandlers({ appName, siteUrl, to, send })` into its webhook route, and only then is `signupMail` turned on for it in the center. Nothing changes until then.
