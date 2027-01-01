---
"@kaperkunde/mail": minor
---

`smtpSettings` and `createMailer` read two more optional settings: `<PREFIX>_ENVELOPE_FROM`, the SMTP envelope's sender when it differs from the `From` header, and `<PREFIX>_TLS_SERVERNAME`, the name the server's certificate is checked against when it differs from the host. Unset, mail is sent as before.
