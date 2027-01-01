# @kaperkunde/kaido

## 0.2.0

### Minor Changes

- ddc803d: Reports can carry log files. `personReport`, `agentReport` and `serverReport` take `logs`, a list of `{ name, text }`: at most 5, redacted like the text, with the ends kept when they are longer than 1 MiB together. A Kaido that refuses them gets the report without, and `Filed.logs` says how many were stored. `createReportRoute` takes them from the body with `logs: true`, which raises its request limit from 64 KiB to 2 MiB; without it nothing changes. The stand-in in `/testing` takes them too. Redaction now drops terminal colour codes whole, and is quick on long words that look like the start of a JWT.

## 0.1.1

### Patch Changes

- a5ae11f: `engines.node` is `>=24`: the oldest Node the packages run on, not the one they are developed with.
- Updated dependencies [a5ae11f]
- Updated dependencies [a5ae11f]
- Updated dependencies [a5ae11f]
  - @kaperkunde/mcp@0.5.0
  - @kaperkunde/next-kit@0.2.1
  - @kaperkunde/security@0.7.0

## 0.1.0

### Minor Changes

- f9b4689: New package: file issues in Kaido from an app. A client that is off without a key, tries again with one `Idempotency-Key` per report and returns a `Result`; report builders for a person, an agent and a server that take addresses, secrets, query strings and the app's own words out; `/route` (handlers with limits per person and per address) and `/react` (an unstyled form); `/mcp` and `/ai` (a tool to report a problem); `/testing` (a stand-in for Kaido).
