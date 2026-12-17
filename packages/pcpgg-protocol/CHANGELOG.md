# @kaperkunde/pcpgg-protocol

## 0.2.0

### Minor Changes

- bbb5eff: `RelayOptions.onTraffic(deviceId, { toPcp, fromPcp })`, optional: called as
  bytes pass through a device's tunnel, with how many moved since the last call
  (`toPcp` from the outside client, `fromPcp` back). Counts only, never data, an
  address or the name asked for; the app decides what to keep (pcp.gg adds them
  up per name per day). It runs inline, adds no buffering, and an exception it
  throws is ignored so it can never break a connection. Leaving it out behaves
  exactly as before. No wire change: `PROTOCOL_VERSION` stays.

## 0.1.2

### Patch Changes

- 40d4cc2: Published through npm trusted publishing (OIDC) from the release workflow, with no npm token. No code changes.

## 0.1.1

### Patch Changes

- b03b4af: Every export now has a `default` condition beside `import`, so the packages also resolve from CommonJS: a `playwright.config.ts` in an app without `"type": "module"`, or a `next.config` that Next compiles to CommonJS. Node 24 `require()`s the ES module directly, so no second build is shipped.

## 0.1.0

### Minor Changes

- bff554e: First release: pcp.gg's tunnel protocol (frames, mux, control), the connector PCP embeds (targets may be functions), and the relay with its Directory interface.
