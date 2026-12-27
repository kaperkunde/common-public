# @kaperkunde/tokens

## 0.9.1

### Patch Changes

- a5ae11f: `engines.node` is `>=24`: the oldest Node the packages run on, not the one they are developed with.

## 0.9.0

### Minor Changes

- 93da3aa: The stub serves `GET /api/v1/voices/:id/sample` (an mp3, `not_found` for a voice it does not have), as the Token Center now does for "play a sample" buttons. `ProviderId` gains `"orq"` (Orq.ai, the center's fourth provider), so `Balance.byProvider` carries an `orq` key; a `switch` over `ProviderId` should allow it.

## 0.8.0

### Minor Changes

- 403420a: `SpeechRequest.language`: the BCP-47 tag of the text read aloud (`"nl-NL"`),
  optional, so a short word such as "de tuin" is not read with the phonetics of a
  guessed language. `createTokenCenter().speech()` sends it in the request body
  unchanged. The center canonicalises it (a string of at most 35 characters that
  `Intl.getCanonicalLocales` accepts, else `invalid_request` with path
  `language`), tells a Realtime voice the language and sends an ElevenLabs Turbo
  or Flash v2.5 voice its base language; other voices ignore it. Leaving it out
  behaves exactly as before (Token Center contract change 84).

## 0.7.0

### Minor Changes

- 4c6cf43: Sign-up alerts from the app. A Token Center app that has opted in (`signupMail`) gets the admin's sign-up notice as a webhook and mails its own admins in its own brand.

  `@kaperkunde/tokens`: the `waitlist.joined` and `waitlist.digest` events (in `WebhookEvent` and `WEBHOOK_EVENT_TYPES`), `TOKEN_HEADERS.handled` (`token-handled`, a response header), and `webhookRoute` answers `token-handled: 1` when a handler for the type ran and returned (never for an unknown type, a type with no handler or a 500). The stub sends both events: `POST /stub/waitlist/mode {"signupMail":true}` for a join, `POST /stub/waitlist/alert` on demand.

  `@kaperkunde/waitlist`: `signupAlertEmail` and `signupDigestEmail` in `@kaperkunde/waitlist/emails`, and `signupAlertHandlers` in `@kaperkunde/waitlist/server` to spread into `webhookRoute`'s handlers. It mails every address `to()` returns, throws when there is none or a send fails (the center retries, then falls back to its own mail), and sends nothing for an event id it already handled.

  Migration: an app takes both packages together (`@kaperkunde/waitlist` now needs `@kaperkunde/tokens` >=0.7.0), spreads `signupAlertHandlers({ appName, siteUrl, to, send })` into its webhook route, and only then is `signupMail` turned on for it in the center. Nothing changes until then.

## 0.6.1

### Patch Changes

- 44edaa4: The stand-in center accepts the statistics routes (`POST /api/v1/stats/events`, `PUT` and `GET /api/v1/stats/config`) and answers what arrived on `GET /stub/stats`.

## 0.6.0

### Minor Changes

- ba9d544: Invite codes and referrals (contract CHANGES 54-62). New types (`InviteOutcome`, `InviteCheck`, `Referral`, `ReferralLink`, `ReferralProgram`, `ImportInvitesRequest`, `InviteSendEvent`, `ReferralQualifiedEvent`, and the rest of the contract's block); `joinWaitlist` passes `invite` and answers `invite`; `WaitlistEntry.inviteCodeId`; `createTokenCenter()` gains `checkInvite`, `importInvites`, `referralProgram`, `referralLinks`, `referralLink`, `setReferralLinkActive`, `recordReferral`, `qualifyReferrals`, `listReferrals`, `referralStats` and `forgetReferrals`; `webhookRoute` handles `invite.send` and `referral.qualified`; the stub serves every new endpoint with controls `/stub/invites`, `/stub/referrals/program`, `/stub/referrals/allowance` and `/stub/invites/send`.

## 0.5.0

### Minor Changes

- e76fd65: `createTokenCenter` gains `deleteWaitlistEntry({ entryId } | { externalId } | { email })`, the client for `DELETE /api/v1/waitlist/{entryId}` and `DELETE /api/v1/waitlist?externalId=|email=` (contract CHANGES 53): it forgets the app's own waiting-list entry and its bonus rows, never the wallet, grants or money history, and throws a `TokenCenterError` with status 404 when there is none. The stub implements both routes. Additive: `CONTRACT_VERSION` stays 1.

## 0.4.0

### Minor Changes

- 1ce571b: The contract's waiting list and stable user ids: `WaitlistEntry` and its request, query and page types, `waitlist.accepted` (a `WebhookEvent`, in `WEBHOOK_EVENT_TYPES`), `grant.received`'s `data.waitlist` and `data.welcome`, and `RenameUserRequest`/`RenameUserResponse`. `createTokenCenter` gains `joinWaitlist`, `findWaitlistEntry`, `waitlistEntry`, `listWaitlist`, `importWaitlist` and `renameUser`. The stub implements the waiting list (join, list, import, open mode, default bonus, `/stub/waitlist/{mode,bonus,accept,reject}`) and renames with aliases. Additive: `CONTRACT_VERSION` stays 1.

## 0.3.1

### Patch Changes

- 9df73da: `PurchaseList` reads the typed partial-refund amount in its `locale`: "250,000" is 250000 tokens in `en`
  rather than 250. New pure `parseUnits(text, locale)` in `units` drops the group separator and spaces,
  takes the locale's decimal separator as the point, and returns `null` for anything else (the existing
  invalid-amount message).

## 0.3.0

### Minor Changes

- 478bf97: The buyer's own currency on refunds, a typed raw error code, and the resume rule (contract changes 40-41).

  - `Purchase` gains optional `presentmentCurrency`, `presentmentTotalCents` and
    `refundablePresentmentCents`; `Refund` gains `presentmentAmountCents` and `presentmentCurrency`.
    `PurchaseList` shows the money back in the buyer's own currency, marked approximate, when they are
    present, and otherwise the purchase currency's figure worded "paid back in the currency you paid
    in, at the rate you paid". New labels `refundableApprox`, `refundConfirmApprox`,
    `refundConfirmButtonApprox`, `refundDoneApprox`, `refundStartedApprox`; `refundable` and
    `refundConfirm` now carry the same-rate wording. `presentmentCentsFor` works out a part refund.
    `formatMoney` honours a currency's own minor unit. The stub simulates it with
    `POST /stub/mode {"presentment":{"currency","rate"}}`.
  - An error code the client does not know keeps the center's own string: `error.centerCode`
    (`detail.centerCode`), beside the status-class `code`, `action`, `retryAfterSeconds`,
    `refundableCreditMicros` and the message. A 5xx with such a code stays `center_unavailable` but
    keeps them too.
  - `liftsPause(event)` in `@kaperkunde/tokens/server`: `purchase.completed`, `grant.received`, and
    `purchase.refund_failed` with `data.balance.availableMicros > 0` are the events to resume paused
    work on.

## 0.2.0

### Minor Changes

- d30dfb0: Token Center refunds of unspent bought credit (contract changes 31-39).

  - `center.purchases(userId, { limit?, cursor? })` lists paid purchases; `Purchase` gains the optional
    `refundableCreditMicros`, `refundableCents`, `refundedCreditMicros` and `refundedCents`.
  - `center.refund(userId, purchaseId, { creditMicros? }, { idempotencyKey })` returns a `Refund` (201
    settled, 202 `pending`). The key is the caller's and required. `refundCentsFor` works out the money
    back to show before asking.
  - Error codes `refund_not_available`, `refund_amount_invalid` and `refund_refused_by_processor`;
    `TokenCenterError.refundableCreditMicros` and `TokenErrorDetail.refundableCreditMicros`.
  - The `refund` history entry, and the webhooks `purchase.refunded` and `purchase.refund_failed`.
  - Browser side: `tokenRoutes` serves `GET purchases` and `POST purchases/:id/refund` for the signed-in
    user only (an `Idempotency-Key` header is required), `createTokenApi` gets `purchases()` and
    `refund()`, and `/react` gets `PurchaseList` (what is refundable, a confirm step showing the money
    back), `usePurchases`, `refundProblem` and the `refund` row in `PurchaseHistory`.
  - The stub simulates purchases listing and refunds (`/stub/mode {"refundRefused"|"refundPending"}`).
  - Unknown values never throw: an unknown history entry type is skipped by `PurchaseHistory` (and
    `historyLine` returns `null`), an unknown webhook type is acknowledged with 200 (`webhookRoute`
    `onUnknown`), and an unknown error code becomes its status class's with the center's own message.

  - `PurchaseList` refunds everything or a typed amount in tokens (up to `refundableCreditMicros`), shows
    the money back before confirming, takes a fresh key per confirmation, retries once after a `wait` hint
    and points to support when the processor refuses; all copy overrides through `labels`.

  **Type-level note:** `verifyWebhook` and `parseWebhookEvent` now return `WebhookEvent |
UnknownWebhookEvent` instead of throwing for a type they do not know; callers that narrow the result may need a guard: use
  `isKnownWebhookEvent(event)` before switching on `event.type`. `webhookRoute` handlers are unchanged.

## 0.1.1

### Patch Changes

- 25075a8: Teach the client the Token Center's provider refusals: `provider_out_of_credit` (503, with
  `provider` and `model` in the detail; nothing charged, do not retry until an admin tops up),
  `provider_rate_limited` (429, with `Retry-After`) and `provider_overloaded` (503, retryable), plus
  `TokenCenterError.retryable` and `RETRYABLE_ERROR_CODES`. `SpeechResult.voiceFallback` and `voiceFallbackFromHeaders` expose
  the `x-token-voice-fallback` header. The stub simulates all of them through `fail` (env
  `TOKENS_STUB_FAIL`, `POST /stub/mode`, the `x-stub-fail` header), with a second voice for the speech fallback.

## 0.1.0

### Minor Changes

- 62e4807: New package: the client for the Token Center, the service that meters every
  model call and keeps users' token balances.

  - `@kaperkunde/tokens`: the contract types (v1), error codes and header names,
    `TokenCenterError` with the center's `code`, `status`, `path` and `callId`,
    unit and money formatting, and the browser's client for the routes an app
    mounts.
  - `@kaperkunde/tokens/server`: a typed app API client that fails closed
    (`center_unavailable`), gateway config and per-call attribution headers for AI
    SDK providers, `chargeFromHeaders` / `callIdFromHeaders`, `tokenErrorOf`,
    webhook verification and a `webhookRoute`, and `tokenRoutes`, a Web
    `Request` handler that keeps the app key off the browser, with a Node adapter
    for the Next pages router.
  - `@kaperkunde/tokens/react`: `TokenBalance`, `BuyTokens` (follows the app's
    packs and bounds), `AutoRefill`, `UsageList`, `PurchaseHistory`,
    `OwnModelForm` (with a tool-choice setting) and hooks, on `--tk-*` CSS
    variables with no Tailwind or CSS modules; forms say what is missing instead
    of disabling their button (`BuyTokens` alone disables its button, and only when
    the center says payments are unavailable, with the reason shown beside it).
  - `@kaperkunde/tokens/styles.css`: a neutral light and dark theme.
  - `@kaperkunde/tokens/stub` and the `tokens-stub` command: a stand-in center
    (including playable silent speech audio) for end-to-end tests and CI.
