# @kaperkunde/security

## 0.7.0

### Minor Changes

- a5ae11f: `/net`: `readCapped` reads a body up to a limit, `describeFetchError` says why a fetch failed, and `publicFetch` with `redirect: "manual"` hands a 3xx back.

### Patch Changes

- a5ae11f: `engines.node` is `>=24`: the oldest Node the packages run on, not the one they are developed with.

## 0.6.0

### Minor Changes

- 2f7fe1e: `clientIpFromHeaders` and `resolveClientIp` now key an IPv6 client by its /64 network (`2001:db8::1` and `2001:db8::2` both give `2001:db8::`) instead of its full address, so a client can no longer get around a per-IP limit by rotating through the /64 it holds. This covers X-Forwarded-For, X-Real-IP and the peer. A new `ipv6Prefix` option (1 to 128, 64 by default) sets another size. IPv4-mapped addresses are IPv4 in every spelling, `::ffff:102:304` included, and `::1` stays itself.

  **Migration:** rate limits need nothing. An app that uses the result as the client's exact address (in a log, say) now gets the network for IPv6; it passes `ipv6Prefix: 128` to keep the full address there.

## 0.5.0

### Minor Changes

- 23fd0a4: `stampPeer` stamps `"unknown"` when the socket has no remote address instead of leaving the header absent, which made the resolver fall back to believing forwarded headers; `resolveClientIp` already hashes it into one untrusted key. New option `stampPeer(req, headerName, { forwardedHeader })` removes any client copy of that marker header and sets it to `"1"` only when the client really sent X-Forwarded-For or X-Real-IP (call it before the framework touches headers), and `ClientIpOptions.forwardedHeader` ignores forwarded headers while the marker is absent and a peer is known. This keeps frameworks that fill X-Forwarded-For with the raw socket address from making a direct client look like forwarded headers from an untrusted proxy. Without the new options nothing changes, apart from the "unknown" stamp.

## 0.4.0

### Minor Changes

- 02fde61: `clientIpFromHeaders` takes the connecting address (`peer`, or `peerHeader`, a header the app's own server stamped). With it known, X-Forwarded-For and X-Real-IP count only from loopback or a peer inside `trustedProxies`; from any other peer the peer itself is the address. New `resolveClientIp` returns `{ ip, source, untrustedForwarded }` so an app can warn once that it sits behind a proxy it was not told about, and `stampPeer(req, headerName)` strips an incoming copy of that header and sets it from the socket in the app's server entry. Without the new options nothing changes.

## 0.3.1

### Patch Changes

- 40d4cc2: Published through npm trusted publishing (OIDC) from the release workflow, with no npm token. No code changes.

## 0.3.0

### Minor Changes

- 28cd704: A new `@kaperkunde/security/redirect` entry exports `safeCallbackUrl` alone, so a login form in the browser can use it: the root entry pulls in `node:net` and `node:crypto`.

## 0.2.1

### Patch Changes

- 2564280: `isPublicAddress` refuses all of `2001::/23`, the IETF protocol assignments block (Teredo, AS112, ORCHID and the rest), rather than Teredo's `2001::/32` alone.
- 3de4f46: `publicFetch`, following redirects (`maxRedirects` above 0), now does what a browser does: Authorization, Cookie and Proxy-Authorization are dropped on a redirect to another origin, and a 303 (or a 301/302 after a POST) is followed as a GET with no body. Before, the caller's credentials went to whatever origin a redirect named.

## 0.2.0

### Minor Changes

- 372d63e: `clientIpFromHeaders` without `trustedProxies` now reads X-Forwarded-For from the right: the entry `hops` places in (1 by default), the address the proxy in front of the app appended. It used to take the left-most entry, which a client can write itself, so anyone could pick their own rate-limit key. A new `hops` option counts more proxies. X-Real-IP is read only when there is no X-Forwarded-For.

  **Migration:** an app behind one proxy that appends needs nothing. An app behind two (a CDN in front of the load balancer, say) passes `hops: 2`, or lists its proxies in `trustedProxies`.

## 0.1.1

### Patch Changes

- b03b4af: Every export now has a `default` condition beside `import`, so the packages also resolve from CommonJS: a `playwright.config.ts` in an app without `"type": "module"`, or a `next.config` that Next compiles to CommonJS. Node 24 `require()`s the ES module directly, so no second build is shipped.

## 0.1.0

### Minor Changes

- 47bc746: First release: rate limiting, client IP behind trusted proxies, safe redirects, same-origin checks, constant-time secret compares, signed link tokens, the admin check, the secret box boot checks, and `/net`: fetches that only reach public addresses, checked as the socket connects.
