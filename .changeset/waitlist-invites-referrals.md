---
"@kaperkunde/waitlist": minor
---

Invite codes and referral links. `join` takes `invite` and answers what the code did (`invite`, or `{ status: "unchecked" }` when the center could not be asked); `checkInvite`, `importInvites`, `referrals` (program, link, links, personalCode, setActive, record, qualify, stats, list, forget), `referralQualifiedHandler`, `inviteSendHandler` and `referralRoutes` on `createWaitlist`/`./server`; `INVITE_PARAM`, `canonicalCode`, `isCodeShape`, `displayCode`, `inviteFromSearch`, `inviteRefusalText` and `UNCHECKED_TEXT` on the root; `inviteEmail` on `./emails`; a new `./react` entry (`useReferrals`, `ReferralLink`) with an optional `react` peer. Peer `@kaperkunde/tokens` is now `>=0.6.0`, and `WaitlistCenter` includes the new center methods.
