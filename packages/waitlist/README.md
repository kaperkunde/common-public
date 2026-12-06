# @kaperkunde/waitlist

The app's side of a beta waiting list kept by the [Token Center](../tokens): join,
bypass reports, the acceptance webhook, the self-heal and the two branded mails.
The center decides, records and tells the admin; **each app keeps its own gate and
sends its own mail**, in its own theme. Nothing here names a center, a key or an app:
all of it is passed in.

No React, no Next, no Better Auth, so pages-router and app-router apps use it alike.

| Entry                         | What                                                                                                                                                                                                                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@kaperkunde/waitlist`        | `decisionOf`, `bonusMicros`, the invite words (`INVITE_PARAM`, `canonicalCode`, `isCodeShape`, `displayCode`, `inviteFromSearch`, `inviteRefusalText`, `UNCHECKED_TEXT`) and the types (re-exported from `@kaperkunde/tokens`)                                            |
| `@kaperkunde/waitlist/emails` | `waitingListEmail`, `welcomeEmail`, `inviteEmail`, `signupAlertEmail`, `signupDigestEmail`, `bonusText`: content for `@kaperkunde/mail`'s mailer                                                                                                                          |
| `@kaperkunde/waitlist/server` | `createWaitlist` (`join`, `admitted`, `check`, `checkInvite`, `settle`, `acceptedHandler`, `importAll`, `importInvites`, `referrals`, `referralQualifiedHandler`, `inviteSendHandler`), `referralRoutes`, `shouldCheck`, `bonusAnnouncedByWelcome`, `signupAlertHandlers` |
| `@kaperkunde/waitlist/react`  | `useReferrals`, `ReferralLink`: the signed-in user's referral links, unstyled (optional peer `react`)                                                                                                                                                                     |

Peers: `@kaperkunde/tokens` ≥ 0.7.0 and `@kaperkunde/mail` ≥ 0.4.0 (types only); `react` ^19 for `/react` only.

## The flow

1. A person signs up (or fills the form). The app marks them **held** locally and calls `join`.
2. The center records the entry and mails the admin. The first request that created it also
   sends the app's waiting-list mail (`sendWaitingEmail`).
3. The admin accepts in the center. It sends a signed `waitlist.accepted` webhook; the app's
   `acceptedHandler` flips the held mark and sends the welcome mail, with the bonus.
4. A lost webhook heals itself: while someone is held, `check` (throttled by `shouldCheck`)
   asks the center and runs the same `settle`.
5. A way in that skips the list (an invite, a friend, a guest device, the admin's own
   address) lets the person in as it always did and reports `admitted` so the center
   records it, gives the app's default bonus and tells the admin. No welcome mail.

The app's local mark is the gate. A center that is down never lets anyone in and never
fails a sign-up: `join` answers `unreported` and the person's next request tries again.
Only a center that is not configured at all can admit (`whenUnconfigured: "admit"`).

## Recipe

```ts
// lib/waitlist.ts
import { createTokenCenter } from "@kaperkunde/tokens/server"
import { createWaitlist } from "@kaperkunde/waitlist/server"
import { waitingListEmail } from "@kaperkunde/waitlist/emails"

export const waitlist = createWaitlist({
  center: () =>
    process.env.TOKENS_URL && process.env.TOKENS_APP_KEY
      ? createTokenCenter({
          baseUrl: process.env.TOKENS_URL,
          apiKey: process.env.TOKENS_APP_KEY,
        })
      : null,
  whenUnconfigured: "hold", // Study Guild: "admit"
  sendWaitingEmail: (entry) =>
    mailer.send({
      to: entry.email,
      ...waitingListEmail({
        appName: "Lore Spawner",
        siteUrl,
        name: entry.displayName,
      }),
    }),
  log: (message, error) => console.error("[waitlist]", message, error),
})
```

```ts
// At sign-up (after verification where the app verifies addresses):
const decision = await waitlist.join({
  email,
  externalId: user.id,
  emailVerified: true,
  source: "signup",
})
if (decision.admitted)
  await letIn(user) // an open list, or no center configured
else await hold(user)

// A bypass:
await waitlist.admitted({ email, externalId: user.id, via: "invite" })
```

```ts
// The webhook: your own conditional flip, then the mail, then the mark.
const settle: Settle = {
  admit: async (entry) => flipIfHeld(entry.externalId), // who is still owed a welcome, else null
  sendWelcome: (entry, who) =>
    mailer.send({
      to: who.to,
      ...welcomeEmail({
        appName: "Lore Spawner",
        siteUrl,
        name: who.name,
        startUrl: siteUrl,
        bonusText: bonusText(entry.bonus, unit), // null at 0: no bonus line
      }),
    }),
  markWelcomed: (entry) => markWelcomed(entry.externalId),
}

export const POST = webhookRoute({
  secret: () => process.env.TOKENS_WEBHOOK_SECRET!,
  handlers: {
    "waitlist.accepted": waitlist.acceptedHandler(settle),
    "grant.received": async (event) => {
      // The welcome mail names a waiting-list bonus: skip your own "tokens arrived" notice.
      if (bonusAnnouncedByWelcome(event)) return
      await notifyTokens(event)
    },
  },
})
```

```ts
// The self-heal, on a held person's next visits:
if (held && shouldCheck(user.id)) {
  const decision = await waitlist.check({ externalId: user.id })
  if (decision?.admitted) await waitlist.settle(decision.entry!, settle)
}
```

```ts
// When an account is deleted, ask the center to forget the waiting-list entry too
// (the wallet and its grants stay). 404 counts as done; "unreachable" is worth retrying.
const result = await waitlist.forget({ externalId: user.id }) // "deleted" | "absent" | "unreachable"
```

`settle` is idempotent: your `admit` is a conditional update (`held → member`), so the webhook
and the self-heal can both run and the person is welcomed once. A failed welcome mail is
rethrown, so the webhook answers 500 and the center redelivers; `markWelcomed` follows only a
mail that was sent. Only an acceptance in the center (`via: "admin"`) sends a welcome: for any
other way in `settle` marks the person welcomed and sends nothing, since they got the app's
ordinary sign-up mail.

`importAll(entries)` backfills people already waiting, in batches of 500. It never mails and
never grants.

## Invite codes and referral links

The center issues the codes and decides what they do; the app carries a code through its sign-up
and grants its own reward. The code is just another field on `join`:

```ts
import {
  INVITE_PARAM,
  inviteFromSearch,
  inviteRefusalText,
  UNCHECKED_TEXT,
} from "@kaperkunde/waitlist"

// 1. /signup?invite=CODE: keep the code through sign-up (cookie, form field, mail verification).
const code = inviteFromSearch(params.get(INVITE_PARAM)) // canonical, or ""

// 2. At sign-up:
const decision = await waitlist.join({
  email,
  externalId: user.id,
  emailVerified: true,
  invite: code,
})
if (decision.admitted) await letIn(user)
else await hold(user)
const invite = decision.invite // only when a code was sent
if (invite?.status === "refused")
  say(inviteRefusalText(invite.reason, { appName: "Study Guild" }))
if (invite?.status === "unchecked") say(UNCHECKED_TEXT) // the center did not answer: never a local fallback
```

A code that does not work never fails the join; the person simply waits as before. `checkInvite(code,
email?)` asks without taking a use (a "your code is good" hint on the form) and answers `null` when
the center cannot be asked.

**Referral links** (an app with a referral campaign). `waitlist.referrals` has `program()` (cached
five minutes), `link`, `links`, `personalCode`, `setActive`, `record`, `qualify`, `stats`, `list` and
`forget`. All but `forget` throw a `TokenCenterError` when the center cannot be reached (an
unconfigured center is `center_unavailable`); `forget` returns `"deleted" | "absent" | "unreachable"`.

```ts
// Mount the browser side (the tokenRoutes pattern; nodeHandler in the pages router):
const handler = referralRoutes({
  waitlist,
  userOf: async (request, scope) => {
    const user = await sessionUser(request)
    if (!user) return null // 401
    if (!(await mayRefer(user, scope)))
      return new Response("Not yet", { status: 403 })
    return { id: user.id }
  },
})
export const GET = handler
export const POST = handler
// GET /api/referrals/links?scope=…  -> { links, allowance, stats }
// POST /api/referrals/links { scope?, label?, email? } -> { link, allowance }
```

```tsx
const { links, allowance, ensure, invite } = useReferrals({ scope: guildId })
<ReferralLink link={links[0]} url={`${site}/invite/${links[0].code}`} classNames={{ root: styles.link }} />
```

`ReferralLink` has no styles of its own (class names and words are props), so an app keeps its look.
When a friend is let in without a join (Study Guild: an existing member following a link; Lore
Spawner: an accepted friend invitation) call `waitlist.referrals.record(...)`; when they reach the
app's milestone, `qualify(...)`. The center answers each with the outcome, and tells the app on
qualifying with a signed `referral.qualified`, which the app grants its own credit for, once per
`event.data.referral.id`:

```ts
export const POST = webhookRoute({
  secret: () => process.env.TOKENS_WEBHOOK_SECRET!,
  handlers: {
    "waitlist.accepted": waitlist.acceptedHandler(settle),
    "referral.qualified": waitlist.referralQualifiedHandler(async (event) => {
      await grantReferralCredit(
        event.data.referral,
        event.data.credited,
        event.data.firstForReferred,
      )
    }),
    // Only for an app the center may ask to mail an admin's personal invite:
    "invite.send": waitlist.inviteSendHandler(async (event) => {
      await mailer.send({
        to: event.data.email,
        ...inviteEmail({
          appName: "pcp.gg",
          siteUrl,
          code: event.data.code,
          url: event.data.url ?? signupUrl(event.data.code),
          expiresAt: event.data.expiresAt,
        }),
      })
    }),
  },
})
```

Account deletion also calls `waitlist.referrals.forget(user.id)`. `importInvites({ codes, referrals,
allowances })` backfills an app's own data once (codes first, then the referrals naming them, 500
a call); run it with the switch still off.

## Emails

`waitingListEmail`, `welcomeEmail` and `inviteEmail` return everything a `mailer.send` takes but the
recipient: `subject`, `heading`, `paragraphs`, `cta`, `reason`. They hold the words only; the
brand is the app's own theme.

- `waitingListEmail({ appName, siteUrl, name?, next?, cta? })`: `next` replaces the "what
  happens next" paragraph, `cta` adds a button.
- `welcomeEmail({ appName, siteUrl, name?, startUrl, startLabel?, bonusText?, code?, extra? })`:
  the button defaults to "Open <App>"; `code` is an invite code set as a bold run.
- `inviteEmail({ appName, siteUrl, name?, code, url, expiresAt?, intro? })`: "Your <App> invite", the code as a bold run and a "Create your account" button.
- `bonusText(bonus, unit)`: "5,000,000 lore tokens" in the app's unit, or `null` for no bonus.

## Sign-up alerts

For an app the center has opted in (`signupMail`), the admin's sign-up notice is a webhook and the
app mails its own admins, in its own brand and from its own address:

```ts
import { signupAlertHandlers } from "@kaperkunde/waitlist/server"

export const POST = webhookRoute({
  secret: () => process.env.TOKENS_WEBHOOK_SECRET!,
  handlers: {
    ...signupAlertHandlers({
      appName: "Demo",
      siteUrl: "https://demo.example",
      to: () => (process.env.ADMIN_EMAILS ?? "").split(","), // read per event
      send: (mail) => mailer.sendStrict(mail), // must reject when the mail did not go
    }),
    // …the other handlers
  },
})
```

`waitlist.joined` mails each admin a `signupAlertEmail({ appName, siteUrl, entry, waiting, reviewUrl,
test? })`; `waitlist.digest` (more than 20 at once) a `signupDigestEmail`, counts only. The handler
throws when `to()` is empty or a send rejects: the route answers 500 without `token-handled`, the
center retries and, after three failed attempts, mails the admin itself. An event id already
handled sends nothing (the last 500 are kept in memory; pass `seen` and `remember` for a durable
check). A partial failure is retried to every admin, so one may get the mail twice.

## Testing

Run the app against `@kaperkunde/tokens/stub`: `POST /stub/waitlist/accept {entryId}` sends the
signed `waitlist.accepted` to your webhook, then a `grant.received` per bonus row; `POST
/stub/waitlist/mode {"signupMail":true}` makes a join send `waitlist.joined`, and `POST
/stub/waitlist/alert {test?, digest?, entryId?}` sends one on demand. See that
package's README for the controls.
