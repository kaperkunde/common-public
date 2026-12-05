---
"@kaperkunde/tokens": minor
---

Invite codes and referrals (contract CHANGES 54-62). New types (`InviteOutcome`, `InviteCheck`, `Referral`, `ReferralLink`, `ReferralProgram`, `ImportInvitesRequest`, `InviteSendEvent`, `ReferralQualifiedEvent`, and the rest of the contract's block); `joinWaitlist` passes `invite` and answers `invite`; `WaitlistEntry.inviteCodeId`; `createTokenCenter()` gains `checkInvite`, `importInvites`, `referralProgram`, `referralLinks`, `referralLink`, `setReferralLinkActive`, `recordReferral`, `qualifyReferrals`, `listReferrals`, `referralStats` and `forgetReferrals`; `webhookRoute` handles `invite.send` and `referral.qualified`; the stub serves every new endpoint with controls `/stub/invites`, `/stub/referrals/program`, `/stub/referrals/allowance` and `/stub/invites/send`.
