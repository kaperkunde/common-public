# @kaperkunde/mail

Every message a Kaperkunde app sends, from one template in the app's theme.

```ts
// lib/email.ts
import { createMailer } from "@kaperkunde/mail"

export const mailer = createMailer({
  prefix: "STUDYGUILD_SMTP", // STUDYGUILD_SMTP_HOST, _PORT, _USER, _PASSWORD, _FROM, _REPLY_TO
  defaultFrom: "Study Guild <noreply@studyguild.my>",
  theme: () => studyGuildTheme(getSiteUrl()),
})

await mailer.send({
  to,
  subject: "Reset your password",
  heading: "Reset your password",
  paragraphs: ["Someone asked to reset the password for this address."],
  cta: { text: "Choose a new password", url },
  reason: "You're receiving this because someone asked to reset your password.",
})
```

| Import                      | What it gives                                                                                                                  |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `@kaperkunde/mail`          | `createMailer` (SMTP under the app's own env prefix, Mailpit on localhost:1025 by default, timeouts), `renderEmail`, the types |
| `@kaperkunde/mail/template` | `renderEmail` alone, with no nodemailer, for previews                                                                          |
| `@kaperkunde/mail/testing`  | `mailpit(url).clear / count / waitFor`, `firstLink`                                                                            |

Two more settings, both optional, for a mail server that needs them:

- `<PREFIX>_ENVELOPE_FROM`: the envelope sender (`MAIL FROM`, where bounces go),
  for a server that takes only senders on its own domain. The `From` a reader sees
  stays `<PREFIX>_FROM`. Unset, it is the address in `<PREFIX>_FROM`.
- `<PREFIX>_TLS_SERVERNAME`: the name the server's certificate is checked against,
  for a server reached under another name or by IP address. Unset, it is
  `<PREFIX>_HOST`. The certificate is checked either way.

A message is text, never markup: paragraphs (with bold runs), one call to
action, an optional second link and footnote, the message's own links (an
unsubscribe), and a required `reason`. The theme holds the brand's name, logo,
colours, fonts, footer links and operator line. The plain-text part lists the
call to action first, which is what `firstLink` reads.

`quote` (optional, one string per line) draws someone else's words, such as an
answer, as an inset block after the paragraphs, and as `> ` lines in the text part.
