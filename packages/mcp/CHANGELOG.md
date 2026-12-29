# @kaperkunde/mcp

## 0.7.0

### Minor Changes

- 711ea04: PCP's placeholders are exported: `isKeptResultHandle` and `isSecretHandle` for the objects (`{"$result": id}`, `{"$secret": name}`), `KEPT_RESULT_PLACEHOLDER` and `secretPlaceholder` for the `placeholders` option, and `keptText` and `secretText` for the text PCP shows in place of a kept value (`[kept: …]`, `[secret: …]`). `holdsPcpPlaceholder` says whether a JSON value holds any of them, at any depth, in keys as well as in values.

## 0.6.0

### Minor Changes

- 15bea70: `/web`: `htmlToMarkdown` has a new `drop` option, asked once of each element, to leave out what a page does not show, in time that grows with the page. `drop` and `prune` now see the page as parsed, before its bounds flatten anything: in 0.5.1, text that a page hid very deep could reach the answer. A page that holds more than 500 elements open is now read only up to there, and templates are no longer read as ordinary elements past 500 of them.

## 0.5.1

### Patch Changes

- d83e3e4: `/web`: long runs of white space were slow to convert, and so were some other unusual pages (formatting elements never closed, very deep nesting, very many scripts or line breaks). `htmlToMarkdown` now takes time in proportion to the page. To do so it bounds what no ordinary page holds: white space past 1,000 characters in a row is cut, what is nested very deep is kept as plain text, and a page that makes more than 250,000 nodes, or parses for too long, is read only that far. The optional peer `@mixmark-io/domino` is now 2.3 or later.

## 0.5.0

### Minor Changes

- a5ae11f: New subpath `@kaperkunde/mcp/web`: web search (Brave, Tavily, Exa, Serper, SearXNG), page reading as Markdown, and `web_search` / `read_page` tools. It needs `@kaperkunde/security` 0.7 or later, `turndown` and `@mixmark-io/domino`, all optional peers; nothing else in the package loads them.

### Patch Changes

- a5ae11f: `engines.node` is `>=24`: the oldest Node the packages run on, not the one they are developed with.
- Updated dependencies [a5ae11f]
- Updated dependencies [a5ae11f]
  - @kaperkunde/auth@0.3.3
  - @kaperkunde/security@0.7.0

## 0.4.0

### Minor Changes

- 33663e5: `statelessMcp` is new, exported from `@kaperkunde/mcp/stateless` (which needs neither `@kaperkunde/auth` nor `jose`) and also from `@kaperkunde/mcp/next`: a web-standard, stateless MCP route (one server per request, JSON or a stream for a long tool) that serves both of the SDK's protocol eras. Lifted unchanged from the Token Center.

## 0.3.0

### Minor Changes

- 97a558f: Add `invalidArgs: "protocol-error"` (bad arguments as a JSON-RPC -32602 naming every path, unknown key and allowed key; default unchanged) and a `/next` subpath with the route plumbing: the Node bridge, bearer verification with a consent re-check, a framework-neutral door with two-bucket rate limits for pages and app routers, and the OAuth scope helpers.

## 0.2.1

### Patch Changes

- 40d4cc2: Published through npm trusted publishing (OIDC) from the release workflow, with no npm token. No code changes.

## 0.2.0

### Minor Changes

- 28cd704: `awaitPatiently`, `PatienceOptions` and `LongSpec` take the outcome type as a parameter (`Out`, `Outcome` by default), so an app whose tools answer in a shape of its own uses them without a cast.

## 0.1.1

### Patch Changes

- b03b4af: Every export now has a `default` condition beside `import`, so the packages also resolve from CommonJS: a `playwright.config.ts` in an app without `"type": "module"`, or a `next.config` that Next compiles to CommonJS. Node 24 `require()`s the ES module directly, so no second build is shipped.

## 0.1.0

### Minor Changes

- b104c8b: First release: the MCP tool factory (strict zod inputs published as JSON Schema 2020-12, all four annotations, one validator before anything runs, outcomes as kinds, rules across arguments under allOf, aliases, inner tools), the shared write-result shape with `no_change`, long tools with progress and a patient "still going" answer, annotations from a tool's class of action, the owner-by-link helpers (`/owner`), and catalogue checks for tests (`/testing`).
