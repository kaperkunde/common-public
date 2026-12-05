# @kaperkunde/waitlist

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
