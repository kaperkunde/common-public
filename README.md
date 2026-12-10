# Kaperkunde common (public)

The shared code behind Kaperkunde's apps (Lore Spawner, PCP, pcp.gg, plek.je,
Study Guild), published to npm as `@kaperkunde/*`. Each package is one job,
written once, tested here, and kept up to date in every app by Renovate.

## Packages

Each has its own README. `@kaperkunde/config` is the first; the rest follow:

| Package                      | What it does                                                                                                          |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `@kaperkunde/config`         | ESLint, Prettier, tsconfig, Vitest and Playwright presets; the Renovate preset                                        |
| `@kaperkunde/legal`          | Rendering and pinning the `kaperkunde/legal` documents                                                                |
| `@kaperkunde/pcpgg-protocol` | pcp.gg's tunnel protocol and connector                                                                                |
| `@kaperkunde/security`       | Rate limits, client IP, safe redirects, secret boxes, boot checks, public-address fetches                             |
| `@kaperkunde/next-kit`       | `Result`, `ActionState`, site and operator helpers, Prisma, the scheduler                                             |
| `@kaperkunde/mail`           | SMTP transport, the themed email template, Mailpit test helpers                                                       |
| `@kaperkunde/auth`           | The Better Auth MCP preset, OAuth discovery, route auth                                                               |
| `@kaperkunde/mcp`            | The MCP tool factory and the owner-by-link helpers                                                                    |
| `@kaperkunde/stripe`         | The checked Stripe webhook core                                                                                       |
| `@kaperkunde/hasura`         | JWTs, server and user clients, the GraphQL courier, the `kk-hasura` template CLI                                      |
| `@kaperkunde/ai`             | Model calls: `runModel`, fallbacks, prompt-cache marks, roles, speech adapters, test fakes                            |
| `@kaperkunde/jobs`           | Job queue: one pending row per scope, leases, reclaim and sweep                                                       |
| `@kaperkunde/ui`             | Design tokens and primitives for the Tailwind apps                                                                    |
| `@kaperkunde/tokens`         | Client for the Token Center: gateway config, webhooks, wallet routes and components                                   |
| `@kaperkunde/waitlist`       | A beta waiting list kept by the Token Center: join, bypass reports, the acceptance webhook and the two branded emails |
| `@kaperkunde/stats`          | Cookie-free visit statistics: the app's tracker and beacon, the ClickHouse store, a Ghost reader and the charts       |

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

## New package

A package's first release needs npm's trusted publishing set up for it, by
hand, once. A missing trust fails the release with `E404 Not Found - PUT`.
`pnpm trust:setup` does the clicking: it checks every public package in
`packages/`, adds the missing trust for `release.yml` and leaves existing ones
alone (`--dry-run` prints the plan; `--first-publish <pkg>` publishes a `0.0.0`
placeholder for a package npm does not have yet, then adds its trust).

1. Run it from claude-dev, after `npm login --auth-type=web`.
2. Approve the one web 2FA and tick "skip two-factor authentication for the
   next 5 minutes".
3. Run it just before the first release: a new trust that has not published
   within 2 days expires.

It needs a person at the keyboard and is never run in CI.
