# @kaperkunde/config

## 1.2.2

### Patch Changes

- 6d0c438: `kk-service-release` no longer fails when the registry is slow to show a tag it has just moved: a lookup that still gives another digest is repeated within the same 30 seconds as one that answers "not found", and then fails as before.

## 1.2.1

### Patch Changes

- b6643f6: `kk-service-release` no longer fails when the registry is slow to show an image it has just accepted: a lookup that answers "not found" is repeated for up to 30 seconds. Any other error still stops the release at once, and the message now says what the registry answered.

## 1.2.0

### Minor Changes

- 519662c: Add `kk-service-release` and `@kaperkunde/config/service-release`: a release step for PCP services. It publishes the service definition pinned to the image just pushed, beside that image and for the same platforms, reads it back without a sign-in, runs an optional check, and only then moves `latest` and `pcp-service`.

## 1.1.0

### Minor Changes

- 4669278: The Playwright preset finds a preinstalled Chromium by itself: with neither `PLAYWRIGHT_CHROMIUM_EXECUTABLE` nor `PW_CHROMIUM_PATH` set, it launches the file `chromium` in `PLAYWRIGHT_BROWSERS_PATH` when there is one, as in cloud sandboxes. Elsewhere nothing changes. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to an empty string to use the browser Playwright downloaded.

## 1.0.1

### Patch Changes

- a5ae11f: `engines.node` is `>=24`: the oldest Node the packages run on, not the one they are developed with.

## 1.0.0

### Major Changes

- 18c1532: The ESLint preset now needs ESLint 10: the optional peer `eslint` is `^10.17.0` instead of `^9.39.5`.

  Migration: install `eslint` 10.17 or later together with `eslint-config-next` 16.5.3 or later, which carries what its plugins need to run on ESLint 10. ESLint 10 reads only the flat config (`eslint.config.mjs`). An app that also extends `@eslint/js`'s `recommended` gets its new rules, `no-useless-assignment` among them. The other presets are unchanged.

## 0.2.0

### Minor Changes

- 97a558f: Add `kk-scaffold` with Dockerfile, hasura.Dockerfile, entrypoint and Coolify compose templates (name and ports parameterised), and a reusable `checks` workflow (`workflow_call`) in `.github/workflows/checks.yml`.

## 0.1.3

### Patch Changes

- 40d4cc2: Published through npm trusted publishing (OIDC) from the release workflow, with no npm token. No code changes.

## 0.1.2

### Patch Changes

- 372d63e: The lint-staged preset passes `--no-warn-ignored` to ESLint, so a staged file the ESLint config ignores (generated code, say) no longer fails `--max-warnings 0`.

## 0.1.1

### Patch Changes

- b03b4af: Every export now has a `default` condition beside `import`, so the packages also resolve from CommonJS: a `playwright.config.ts` in an app without `"type": "module"`, or a `next.config` that Next compiles to CommonJS. Node 24 `require()`s the ES module directly, so no second build is shipped.

## 0.1.0

### Minor Changes

- 596a1eb: First release: ESLint (Next 16 flat), Prettier, tsconfig, Vitest, Playwright and lint-staged presets, and the shared Renovate preset.
