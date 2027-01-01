---
"@kaperkunde/kaido": minor
---

Reports can carry log files. `personReport`, `agentReport` and `serverReport` take `logs`, a list of `{ name, text }`: at most 5, redacted like the text, with the ends kept when they are longer than 1 MiB together. A Kaido that refuses them gets the report without, and `Filed.logs` says how many were stored. `createReportRoute` takes them from the body with `logs: true`, which raises its request limit from 64 KiB to 2 MiB; without it nothing changes. The stand-in in `/testing` takes them too. Redaction now drops terminal colour codes whole, and is quick on long words that look like the start of a JWT.
