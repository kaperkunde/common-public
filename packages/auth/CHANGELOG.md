# @kaperkunde/auth

## 0.3.3

### Patch Changes

- a5ae11f: `engines.node` is `>=24`: the oldest Node the packages run on, not the one they are developed with.

## 0.3.2

### Patch Changes

- eb0b830: `mcpAuthPreset` no longer lets anonymous traffic keep a known client from reconnecting. Every client metadata document was fetched on one budget for the whole process, so a flood of made-up client ids could use it up and a stored client (Claude) was refused once its document was due for a re-check. Stored clients are now re-checked on their own origin's budget, and only clients that are not stored yet share the old one. When DNS lookups, which the whole process shares, leave no capacity for a re-check, a stored client is used as it is until an hour after its last check; so during a flood a changed or withdrawn metadata document can stay in use for up to an hour. Apps change nothing.

## 0.3.1

### Patch Changes

- 40d4cc2: Published through npm trusted publishing (OIDC) from the release workflow, with no npm token. No code changes.

## 0.3.0

### Minor Changes

- 28cd704: `mcpAuthPreset` types its plugins one by one (`McpPresetPlugins`), with any `extraPlugins` after them, so `betterAuth({...mcpAuthPreset(…)})` takes them without a cast and `auth.api` knows the endpoints they add (`getJwks`, the consent calls). 0.2.1 had widened them to `BetterAuthPlugin[]`, which lost those endpoints.

## 0.2.1

### Patch Changes

- 2564280: `mcpAuthPreset`'s `extraPlugins` is typed as Better Auth plugins and the returned `plugins` is `BetterAuthPlugin[]`, so it type-checks in `betterAuth({…})` without a cast.

## 0.2.0

### Minor Changes

- 75a3c26: A new `@kaperkunde/auth/forms` entry gives the form helpers (`validatePassword`, `withResetPasswordEmail`, `authErrorMessage`, `oauthRedirectFrom` and their constants) without anything server-only, so a client component can import them. The root entry pulls in `node:crypto`.

## 0.1.1

### Patch Changes

- b03b4af: Every export now has a `default` condition beside `import`, so the packages also resolve from CommonJS: a `playwright.config.ts` in an app without `"type": "module"`, or a `next.config` that Next compiles to CommonJS. Node 24 `require()`s the ES module directly, so no second build is shipped.

## 0.1.0

### Minor Changes

- 60acb69: First release: the Better Auth MCP preset and discovery routes, MCP URLs, scope and consent checks, bearer challenges, opaque access tokens, and the auth forms' password rule, reset link and error messages.
