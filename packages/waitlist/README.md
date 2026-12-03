# @kaperkunde/waitlist

The app's side of a beta waiting list kept by the [Token Center](../tokens): join,
bypass reports, the acceptance webhook, the self-heal and the two branded mails.
The center decides, records and tells the admin; **each app keeps its own gate and
sends its own mail**, in its own theme. Nothing here names a center, a key or an app:
all of it is passed in.

No React, no Next, no Better Auth, so pages-router and app-router apps use it alike.

| Entry                         | What                                                                                                                               |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `@kaperkunde/waitlist`        | `decisionOf`, `bonusMicros` and the types (re-exported from `@kaperkunde/tokens`)                                                  |
| `@kaperkunde/waitlist/emails` | `waitingListEmail`, `welcomeEmail`, `bonusText`: content for `@kaperkunde/mail`'s mailer                                           |
| `@kaperkunde/waitlist/server` | `createWaitlist` (`join`, `admitted`, `check`, `settle`, `acceptedHandler`, `importAll`), `shouldCheck`, `bonusAnnouncedByWelcome` |

Peers: `@kaperkunde/tokens` ≥ 0.4.0 and `@kaperkunde/mail` ≥ 0.4.0 (types only).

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

## Emails

`waitingListEmail` and `welcomeEmail` return everything a `mailer.send` takes but the
recipient: `subject`, `heading`, `paragraphs`, `cta`, `reason`. They hold the words only; the
brand is the app's own theme.

- `waitingListEmail({ appName, siteUrl, name?, next?, cta? })`: `next` replaces the "what
  happens next" paragraph, `cta` adds a button.
- `welcomeEmail({ appName, siteUrl, name?, startUrl, startLabel?, bonusText?, code?, extra? })`:
  the button defaults to "Open <App>"; `code` is an invite code set as a bold run.
- `bonusText(bonus, unit)`: "5,000,000 lore tokens" in the app's unit, or `null` for no bonus.

## Testing

Run the app against `@kaperkunde/tokens/stub`: `POST /stub/waitlist/accept {entryId}` sends the
signed `waitlist.accepted` to your webhook, then a `grant.received` per bonus row. See that
package's README for the controls.
