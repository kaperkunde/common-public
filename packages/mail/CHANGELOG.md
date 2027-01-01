# @kaperkunde/mail

## 0.6.0

### Minor Changes

- 762ce70: `smtpSettings` and `createMailer` read two more optional settings: `<PREFIX>_ENVELOPE_FROM`, the SMTP envelope's sender when it differs from the `From` header, and `<PREFIX>_TLS_SERVERNAME`, the name the server's certificate is checked against when it differs from the host. Unset, mail is sent as before.

## 0.5.1

### Patch Changes

- a5ae11f: `engines.node` is `>=24`: the oldest Node the packages run on, not the one they are developed with.

## 0.5.0

### Minor Changes

- d2c93b2: Add an optional `quote` to `EmailContent`: an inset block in the HTML part and `> ` lines in the text part.

## 0.4.1

### Patch Changes

- 40d4cc2: Published through npm trusted publishing (OIDC) from the release workflow, with no npm token. No code changes.

## 0.4.0

### Minor Changes

- 28cd704: `smtpSettings` reads `<PREFIX>_SECURE`: `true` or `false` says outright whether TLS is implicit, and anything else leaves it to the port (465 implicit, STARTTLS otherwise), as before.

## 0.3.0

### Minor Changes

- 2564280: `createMailer` takes an optional `render(content, theme)`, for an app whose mail has a layout of its own that no theme can express. It defaults to `renderEmail`.

## 0.2.0

### Minor Changes

- 75a3c26: `EmailTheme` takes `maxWidth` (the card's width in px, 520 when unset) and `nameLetterSpacing` (CSS letter spacing for the name beside the logo), so an app's mail keeps its own proportions.

## 0.1.1

### Patch Changes

- b03b4af: Every export now has a `default` condition beside `import`, so the packages also resolve from CommonJS: a `playwright.config.ts` in an app without `"type": "module"`, or a `next.config` that Next compiles to CommonJS. Node 24 `require()`s the ES module directly, so no second build is shipped.

## 0.1.0

### Minor Changes

- 074143e: First release: the themed email template (HTML and text from the same content), SMTP under an app's own env prefix, and Mailpit helpers for end-to-end tests.
