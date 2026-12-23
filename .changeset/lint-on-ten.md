---
"@kaperkunde/config": major
---

The ESLint preset now needs ESLint 10: the optional peer `eslint` is `^10.17.0` instead of `^9.39.5`.

Migration: install `eslint` 10.17 or later together with `eslint-config-next` 16.5.3 or later, which carries what its plugins need to run on ESLint 10. ESLint 10 reads only the flat config (`eslint.config.mjs`). An app that also extends `@eslint/js`'s `recommended` gets its new rules, `no-useless-assignment` among them. The other presets are unchanged.
