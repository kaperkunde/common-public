# Kaperkunde common (public)

The shared code behind Kaperkunde's apps (Lore Spawner, PCP, pcp.gg, plek.je,
Study Guild), published to npm as `@kaperkunde/*`. Each package is one job,
written once, tested here, and kept up to date in every app by Renovate.

## Packages

Each has its own README:

| Package                      | What it does                                                                                                                                    |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `@kaperkunde/config`         | ESLint, Prettier, tsconfig, Vitest and Playwright presets; the Renovate preset; deploy templates; the release step for PCP services             |
| `@kaperkunde/legal`          | Rendering and pinning the `kaperkunde/legal` documents                                                                                          |
| `@kaperkunde/pcpgg-protocol` | pcp.gg's tunnel protocol and connector                                                                                                          |
| `@kaperkunde/security`       | Rate limits, client IP, safe redirects, secret boxes, boot checks, public-address fetches                                                       |
| `@kaperkunde/next-kit`       | `Result`, `ActionState`, site and operator helpers, Prisma, the scheduler                                                                       |
| `@kaperkunde/mail`           | SMTP transport, the themed email template, Mailpit test helpers                                                                                 |
| `@kaperkunde/auth`           | The Better Auth MCP preset, OAuth discovery, route auth                                                                                         |
| `@kaperkunde/mcp`            | The MCP tool factory and the owner-by-link helpers; web search and page reading                                                                 |
| `@kaperkunde/stripe`         | The checked Stripe webhook core                                                                                                                 |
| `@kaperkunde/hasura`         | JWTs, server and user clients, the GraphQL courier, the `kk-hasura` template CLI                                                                |
| `@kaperkunde/ai`             | Model calls: `runModel`, fallbacks, prompt-cache marks, roles, speech adapters, embeddings, an agent engine (`/agents`, `/tools`), test fakes   |
| `@kaperkunde/jobs`           | Job queue: one pending row per scope, leases, reclaim and sweep                                                                                 |
| `@kaperkunde/ui`             | Design tokens and primitives for the Tailwind apps                                                                                              |
| `@kaperkunde/tokens`         | Client for the Token Center: gateway config, webhooks, wallet routes and components                                                             |
| `@kaperkunde/waitlist`       | A beta waiting list kept by the Token Center: join, bypass reports, the acceptance webhook and the two branded emails                           |
| `@kaperkunde/stats`          | Cookie-free visit statistics: the app's tracker and beacon, the ClickHouse store, a Ghost reader and the charts                                 |
| `@kaperkunde/kaido`          | Files issues in Kaido: client, redacting reports, route and form, MCP and AI tools, a stand-in for tests                                        |
| `@kaperkunde/jwt-auth`       | Signs in to APIs with a short-lived JWT from a private key, or a token traded for it; App Store Connect and GitHub Apps ready-made              |
| `@kaperkunde/agent-sessions` | The Agent Sessions protocol (an ACP extension): coding-agent sessions over MCP, HTTP and ACP, with its spec, OpenAPI file and conformance suite |

## Public or private

This repository is public and MIT. A component goes to the private
`kaperkunde/common` instead only if it:

1. reveals private product internals (roadmap, pricing logic, a private
   service's API contract);
2. names internal infrastructure (hostnames, deploy topology, self-hosted
   runners); or
3. depends on secrecy for its value (anti-abuse heuristics, sign-up
   allowlists).

Everything else is public, even when only private apps use it. App specifics
(scopes, themes, env-var prefixes) are passed in as parameters, so a generic
package exposes nothing about the app using it.

## Working here

```bash
pnpm install
pnpm lint && pnpm format:check && pnpm build && pnpm typecheck && pnpm test
pnpm changeset        # in every pull request that changes a package
```

Releases are automatic: merging to `main` opens or updates a "Version
packages" pull request; merging that publishes to npm.

A published package's `engines.node` (`>=24`) is the oldest Node it runs on, not the toolchain's
(`.nvmrc`). Renovate leaves it alone; raising it takes a changeset.

## New package

First see whether it can be a new subpath of a package that does the same job
(as `@kaperkunde/ai/embeddings` is): that needs no setup at npm.

npm wants a person with two-factor authentication to approve a package's first
version and to add its trusted publisher (the "trust"); a token or a CI job cannot.
That is once per package: every release after it is automatic.

```bash
pnpm release:new @kaperkunde/<package>
```

does it for one new package. It needs no terminal, so Claude can run it for you,
but never in CI. The package must be in `packages/`, with a changeset or a version
to release. The command signs in to npm, publishes a `0.0.0` placeholder, which
cannot be undone, adds the trust, checks both and signs out again. For each step
that needs you it prints `APPROVE: <what for> <link>` and waits up to 20 minutes.
Tick "skip two-factor authentication for the next 5 minutes" at the first approval
that offers it. npm's docs promise that skip only between `npm trust` commands, so
it may still ask again for the trust and for the check. If it stops
halfway, run it again: it continues where it was. Do it just before merging the
"Version packages" pull request, because npm drops a trust that has not published
within 2 days.

`npm stage publish` can create a package too: without two-factor authentication,
and with its own public placeholder, `0.0.0-stage`. A person must still approve the
staged version, and the trust can only be added after that placeholder exists. So it
saves no person, and we do not use it.

### Trusts for existing packages

`pnpm trust:setup` adds the trust for all packages that need it in one go:

1. Merge everything else first. Just before merging the "Version packages" pull
   request, check out its branch, `changeset-release/main`: only there do the
   packages have the versions about to be released. npm drops a trust that has
   not published within 2 days, though it still lists it.
2. In a terminal, after `npm login --auth-type=web`, run `pnpm trust:setup`. Add
   `--first-publish <pkg>` for each package npm does not have yet; that publishes
   a `0.0.0` placeholder. `--dry-run` prints the plan and needs no login.
3. At the first approval of a trust, tick "skip two-factor authentication for
   the next 5 minutes", so that it covers the others too.

It gives a new trust to every package that has a version to release and that no
trusted publisher has released yet, and leaves the rest alone. An expired trust
stays beside the new one. npm's docs say to delete it first; adding beside it saves
approvals but is untested. `--renew <pkg>` deletes the old trust first, for any
package.

A missing or expired trust fails the release with `E404 Not Found - PUT`; the
release run warns about each package it could happen to, and after a failure lists
the packages that did not go out. Run `pnpm trust:setup`
(from `main` now, as the pull request is merged), then re-run the failed job. If it
fails again, do the same with `--renew <pkg>`.
