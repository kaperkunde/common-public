---
"@kaperkunde/mcp": minor
---

PCP's placeholders are exported: `isKeptResultHandle` and `isSecretHandle` for the objects (`{"$result": id}`, `{"$secret": name}`), `KEPT_RESULT_PLACEHOLDER` and `secretPlaceholder` for the `placeholders` option, and `keptText` and `secretText` for the text PCP shows in place of a kept value (`[kept: …]`, `[secret: …]`). `holdsPcpPlaceholder` says whether a JSON value holds any of them, at any depth, in keys as well as in values.
