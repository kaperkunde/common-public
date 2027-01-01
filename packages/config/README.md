# @kaperkunde/config

The presets Kaperkunde's Next.js apps share, so a lint rule, a formatting
choice or a test setting changes in one place.

| Import                                  | Use it in                                                                            |
| --------------------------------------- | ------------------------------------------------------------------------------------ |
| `@kaperkunde/config/prettier`           | `"prettier": "@kaperkunde/config/prettier"` in `package.json`                        |
| `@kaperkunde/config/eslint`             | `eslint.config.mjs`: `export default nextConfig({ ignores, extra })`                 |
| `@kaperkunde/config/tsconfig/next.json` | `tsconfig.json`: `"extends"` (add the app's own `paths` and `include`)               |
| `@kaperkunde/config/vitest`             | `vitest.config.mts`: `appVitestConfig({ root: import.meta.dirname })`                |
| `@kaperkunde/config/playwright`         | `playwright.config.ts`: `defineConfig(appPlaywrightConfig({ ... }))`                 |
| `@kaperkunde/config/lint-staged`        | `lint-staged.config.mjs`: `export { default } from "@kaperkunde/config/lint-staged"` |

The Renovate preset lives in this repository at `renovate/default.json`:
`"extends": ["github>kaperkunde/common-public//renovate/default"]`.

The Playwright preset launches a preinstalled Chromium when the machine has
one: the file `chromium` in `PLAYWRIGHT_BROWSERS_PATH`, as cloud sandboxes have
it, without any setup. `PLAYWRIGHT_CHROMIUM_EXECUTABLE` names another one
(`PW_CHROMIUM_PATH` is still read); set it to an empty string to use the browser
Playwright downloaded. A project for Firefox or WebKit needs its own
`launchOptions` (`use: { launchOptions: {} }`) on such a machine.

ESLint presets need `eslint` 10, `eslint-config-next` 16 and
`eslint-config-prettier` installed in the app; the Vitest and Playwright
helpers need `vitest` and `@playwright/test`. All are optional peers, so an
app installs only what it uses.

## Deploy templates and the reusable checks workflow

`kk-scaffold` copies Dockerfile, hasura.Dockerfile, entrypoint and a Coolify
compose file into an app with the name substituted:

```bash
npx kk-scaffold --name aj                       # all four, into the current directory
npx kk-scaffold --name aj compose --set port=4000 --force
```

| Template            | Written to                   | What it is                                                                                                                                                                |
| ------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dockerfile`        | `deploy/Dockerfile`          | Next app: pnpm build stage (NEXT_PUBLIC_* as build args, placeholder env for the build), runtime stage, entrypoint                                                        |
| `hasura-dockerfile` | `deploy/hasura.Dockerfile`   | Hasura CLI with `hasura/migrations` and `hasura/metadata` copied in, for the `migrate` service                                                                            |
| `entrypoint`        | `deploy/entrypoint.sh`       | `better-auth migrate` (never wedges the app), then `next start`                                                                                                           |
| `compose`           | `docker-compose.coolify.yml` | postgres, hasura, a one-shot `migrate` (`depends_on: service_completed_successfully`) and the app, with Coolify magic variables; hook secret and Better Auth secret wired |

Variables (`--set key=value`): `name_upper`, `db`, `db_env`, `node_version`,
`pnpm_version`, `hasura_version`, `postgres_version`, `port`, `auth_config`,
`auth_dir`. Existing files are skipped unless `--force`. The templates are
untested against a Docker daemon here: build once before relying on them.

Reusable checks workflow (pnpm, `.nvmrc`, install, lint, format:check,
typecheck, test, build):

```yaml
jobs:
  checks:
    uses: kaperkunde/common-public/.github/workflows/checks.yml@main
    with:
      runner: ubuntu-latest # or a self-hosted runner label
```

Inputs: `runner`, `node-version-file`, `working-directory`, `run-lint`,
`run-format`, `run-typecheck`, `run-test`, `run-build`, `build-env`.

## Releasing a PCP service

A PCP service definition pins its image by digest, which exists only after the
build, so a definition kept in the repository is always one release behind.
`kk-service-release` publishes a copy pinned to the image just pushed, beside
that image. Its owner reads it with:

```bash
docker run --rm ghcr.io/<owner>/<service>:pcp-service
```

The service needs Docker with buildx and Node 24 in its workflow, not a
`package.json`. Push the image as `sha-<commit>` only and leave the tags people
follow to this step:

```yaml
concurrency: { group: release, cancel-in-progress: false } # one at a time, so the tags belong together
# permissions: contents: read, packages: write
steps:
  # checkout, setup-node, setup-buildx, login, then build and push <image>:sha-<commit>, sign and attest it
  - run: npx --yes --package @kaperkunde/config@<version> kk-service-release --image "$IMAGE:sha-$GITHUB_SHA"
```

It takes the image's digest and platforms from the registry, writes the
definition with that digest, and publishes it as `pcp-service-sha-<commit>`: the
same image with the definition on top, printing it. Then it pulls that without
the job's sign-in, compares it, and runs `--check`. Only after all that do
`latest` and, last, `pcp-service` move. If anything fails before that, both
still name the previous release.

A registry can take a moment to show an image it has just accepted. When a lookup
answers "not found", or a tag just moved still shows another digest, the step
looks again for up to 30 seconds; any other error stops it at once.

| Option             | Default                 | What it is                                                                                                                                          |
| ------------------ | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--image`          | required                | The pushed image, `repository:tag` or `repository@sha256:digest`                                                                                    |
| `--commit`         | `GITHUB_SHA`            | The commit it was built from                                                                                                                        |
| `--definition`     | `docs/pcp-service.yaml` | The service definition. Its one top-level `image` is replaced; comments that start a line are left out                                              |
| `--tag`            | `latest`                | A tag of the image to move; repeat for more                                                                                                         |
| `--definition-tag` | `pcp-service`           | The definition's tag                                                                                                                                |
| `--check`          | none                    | A shell command that must succeed first, such as a test install. It gets `SERVICE_IMAGE` and `SERVICE_DEFINITION` (a file), and no registry sign-in |

As step outputs it gives `image` and `definition`, both by digest, to sign or
attest the definition too. The image must have `cat`, a platform the runner can
run, and be public: a new package on GHCR is private, so make it public and run
the job again when the first release stops at the read-back.

`pinServiceDefinition(text, image)` and `releaseService(options)` from
`@kaperkunde/config/service-release` do the same from code.
