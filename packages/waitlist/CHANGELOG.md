# @kaperkunde/waitlist

## 0.4.1

### Patch Changes

- a5ae11f: `engines.node` is `>=24`: the oldest Node the packages run on, not the one they are developed with.
- Updated dependencies [a5ae11f]
  - @kaperkunde/mail@0.5.1
  - @kaperkunde/tokens@0.9.1

## 0.4.0

### Minor Changes

- 4c6cf43: Sign-up alerts from the app. A Token Center app that has opted in (`signupMail`) gets the admin's sign-up notice as a webhook and mails its own admins in its own brand.

  `@kaperkunde/tokens`: the `waitlist.joined` and `waitlist.digest` events (in `WebhookEvent` and `WEBHOOK_EVENT_TYPES`), `TOKEN_HEADERS.handled` (`token-handled`, a response header), and `webhookRoute` answers `token-handled: 1` when a handler for the type ran and returned (never for an unknown type, a type with no handler or a 500). The stub sends both events: `POST /stub/waitlist/mode {"signupMail":true}` for a join, `POST /stub/waitlist/alert` on demand.

  `@kaperkunde/waitlist`: `signupAlertEmail` and `signupDigestEmail` in `@kaperkunde/waitlist/emails`, and `signupAlertHandlers` in `@kaperkunde/waitlist/server` to spread into `webhookRoute`'s handlers. It mails every address `to()` returns, throws when there is none or a send fails (the center retries, then falls back to its own mail), and sends nothing for an event id it already handled.

  Migration: an app takes both packages together (`@kaperkunde/waitlist` now needs `@kaperkunde/tokens` >=0.7.0), spreads `signupAlertHandlers({ appName, siteUrl, to, send })` into its webhook route, and only then is `signupMail` turned on for it in the center. Nothing changes until then.

### Patch Changes

- Updated dependencies [4c6cf43]
  - @kaperkunde/tokens@0.7.0

## 0.3.0

### Minor Changes

- ba9d544: Invite codes and referral links. `join` takes `invite` and answers what the code did (`invite`, or `{ status: "unchecked" }` when the center could not be asked); `checkInvite`, `importInvites`, `referrals` (program, link, links, personalCode, setActive, record, qualify, stats, list, forget), `referralQualifiedHandler`, `inviteSendHandler` and `referralRoutes` on `createWaitlist`/`./server`; `INVITE_PARAM`, `canonicalCode`, `isCodeShape`, `displayCode`, `inviteFromSearch`, `inviteRefusalText` and `UNCHECKED_TEXT` on the root; `inviteEmail` on `./emails`; a new `./react` entry (`useReferrals`, `ReferralLink`) with an optional `react` peer. Peer `@kaperkunde/tokens` is now `>=0.6.0`, and `WaitlistCenter` includes the new center methods.

### Patch Changes

- Updated dependencies [ba9d544]
  - @kaperkunde/tokens@0.6.0

## 0.2.0

### Minor Changes

- e76fd65: `waitlist.forget({ externalId } | { entryId })` asks the center to delete a person's waiting-list entry (call it when their account is deleted): it answers `"deleted"`, `"absent"` (the center has none, or none is configured: done) or `"unreachable"` (worth retrying), and never throws. `WaitlistCenter` now includes `deleteWaitlistEntry`, so the peer range for `@kaperkunde/tokens` is `>=0.5.0`.

### Patch Changes

- Updated dependencies [e76fd65]
  - @kaperkunde/tokens@0.5.0

## 0.1.0

### Minor Changes

- d70fb0d: New package: the app's side of a beta waiting list kept by the Token Center. `createWaitlist` (join, bypass reports, the self-heal, `settle`, the `waitlist.accepted` handler, backfill), `decisionOf`, `shouldCheck`, and the two branded mails (`waitingListEmail`, `welcomeEmail`, `bonusText`) as content for `@kaperkunde/mail`.

### Patch Changes

- Updated dependencies [1ce571b]
  - @kaperkunde/tokens@0.4.0
