#!/usr/bin/env node
// Prepares the first release of a new package at npm, without a terminal: signs
// in, publishes a 0.0.0 placeholder, adds the trusted publisher, checks both and
// signs out. See README, "New package".
//
//   pnpm release:new <package>
//
// npm wants a person for this. Each time it does, one line says so, and the
// command waits up to 20 minutes for the approval:
//
//   APPROVE: <what for> <link>
//
// The sign-in lives in an npmrc in a temporary folder and ends with the command,
// also when it fails or is stopped. Naming the package is the confirmation. Run it
// again to continue where it stopped.
//
// One approval can cover the rest. npm's "skip for 5 minutes" holds for one sign-in
// from one address, so everything here shares one sign-in and the trust follows the
// placeholder at once. npm's docs promise the skip only for `npm trust`, so it may
// still ask again after the publish.

import { spawn } from "node:child_process"
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import {
  authRequest,
  matchesTrust,
  npmError,
  npmIsNew,
  parseTrustList,
  planNew,
  redact,
  trustArgs,
} from "./npm-trust-logic.mjs"
import {
  documentOnNpm,
  npm,
  packages,
  placeholder,
  root,
} from "./npm-trust-shared.mjs"

const APPROVAL_MS = 20 * 60_000
const TRUST_LIFE_MS = 2 * 24 * 60 * 60_000

/** An outcome to report, not a bug: its message is all there is to say. */
class Stop extends Error {}

const askApproval = (what, url) => {
  console.log(`APPROVE: ${what} ${url}`)
  console.log(
    'If npm offers it, tick "skip two-factor authentication for the next 5 minutes": it can cover the next steps too.',
  )
}

/** The sign-in as a header, as npm sends it when it waits; only to the registry. */
const signInHeader = (url, { NPM_CONFIG_USERCONFIG, NPM_CONFIG_REGISTRY }) => {
  if (new URL(url).origin !== new URL(NPM_CONFIG_REGISTRY).origin) return {}
  const token = /:_authToken="?([^"\s]+)/.exec(
    readFileSync(NPM_CONFIG_USERCONFIG, "utf8"),
  )?.[1]
  return token ? { authorization: `Bearer ${token}` } : {}
}

/**
 * Waits until the person has approved, and returns npm's one-time password. npm
 * answers 202 until then; anything it will not take back means no.
 */
export const waitForApproval = async (
  doneUrl,
  signal,
  { ms = APPROVAL_MS, headers = {} } = {},
) => {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    let res
    try {
      res = await fetch(doneUrl, {
        headers,
        signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      })
      if (res.status === 200) {
        const { token } = await res.json()
        if (token) return token
      }
      await res.body?.cancel().catch(() => {})
    } catch {
      signal.throwIfAborted() // else the network failed: ask again
    }
    if (res && res.status !== 202 && res.status !== 429 && res.status < 500)
      throw new Stop(
        `the approval was refused or has expired (npm answered ${res.status}). If nobody refused it, run this where every request leaves from the same address: a cloud sandbox may use several`,
      )
    const wait = Number(res?.headers.get("retry-after")) * 1000 || 2000
    await sleep(Math.min(wait, Math.max(0, deadline - Date.now())), undefined, {
      signal,
    })
  }
  throw new Stop("nobody approved in time")
}

/** The environment for npm: this sign-in only, nothing of the user's own. */
const npmEnv = (home, registry) => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !/^npm_config_(.*(auth|password|registry).*|userconfig|globalconfig|otp|scope|provenance|dry_run|json)$/i.test(
          key,
        ) && key !== "NODE_AUTH_TOKEN",
    ),
  )
  return {
    ...env,
    NPM_CONFIG_USERCONFIG: join(home, "npmrc"),
    NPM_CONFIG_GLOBALCONFIG: join(home, "globalrc"),
    NPM_CONFIG_LOGS_DIR: join(home, "logs"),
    NPM_CONFIG_REGISTRY: registry,
  }
}

/** Runs npm without a terminal. `onOutput` gets all of stdout so far. */
const run = (args, { cwd, env, signal, onOutput, detached }) =>
  new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const child = spawn("npm", args, {
      cwd,
      env,
      detached,
      stdio: ["ignore", "pipe", "pipe"],
    })
    let stdout = ""
    let stderr = ""
    const stop = () => child.kill()
    signal.addEventListener("abort", stop)
    child.stdout.setEncoding("utf8").on("data", (text) => {
      stdout += text
      onOutput?.(stdout)
    })
    child.stderr.setEncoding("utf8").on("data", (text) => (stderr += text))
    child.on("error", reject)
    child.on("close", (code) => {
      signal.removeEventListener("abort", stop)
      if (signal.aborted) reject(signal.reason)
      else resolve({ status: code ?? 1, stdout, stderr })
    })
  })

const reason = (r) =>
  redact(
    npmError(r.stdout)?.summary ||
      /^npm error (?!code )(.+)$/m.exec(r.stderr)?.[1] ||
      `npm stopped with ${r.status}`,
  )

const signIn = async (options) => {
  const late = AbortSignal.timeout(APPROVAL_MS)
  let asked = false
  const onOutput = (text) => {
    // The whole line, so that a link cut in two is not taken for the link.
    const url = /^(https?:\/\/\S+)\r?\n/m.exec(text)?.[1]
    if (!url || asked) return
    asked = true
    askApproval("sign in to npm", url)
  }
  let r
  try {
    r = await run(["login", "--auth-type=web"], {
      ...options,
      onOutput,
      signal: AbortSignal.any([options.signal, late]),
    })
  } catch (e) {
    if (late.aborted && !options.signal.aborted)
      throw new Stop("sign-in: nobody approved in time")
    throw e
  }
  if (r.status !== 0)
    throw new Stop(
      `sign-in: ${asked ? "the approval was refused or has expired" : reason(r)}`,
    )
}

/** Signs out when signed in. Returns false when npm may still have the session. */
const signOut = async (options) => {
  const { NPM_CONFIG_USERCONFIG: file } = options.env
  if (!existsSync(file) || !readFileSync(file, "utf8").includes("_authToken"))
    return true
  const r = await run(["logout"], {
    ...options,
    // Its own process group, so that a second Ctrl-C does not stop it.
    detached: true,
    signal: AbortSignal.timeout(60_000),
  }).catch(() => undefined)
  return r?.status === 0
}

/** Runs one npm command, with a person's approval when npm asks for it. */
const withApproval = async (what, args, options) => {
  let { env } = options
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await run([...args, "--json"], { ...options, env })
    const need = authRequest(r.stdout, r.stderr)
    if (!need) {
      if (r.status === 0) return r.stdout
      throw new Stop(`${what}: ${reason(r)}`)
    }
    if (!need.authUrl || !need.doneUrl)
      throw new Stop(`${what}: npm gave no link to approve it with`)
    askApproval(what, need.authUrl)
    try {
      const otp = await waitForApproval(need.doneUrl, options.signal, {
        headers: signInHeader(need.doneUrl, options.env),
      })
      env = { ...options.env, NPM_CONFIG_OTP: otp }
    } catch (e) {
      throw e instanceof Stop ? new Stop(`${what}: ${e.message}`) : e
    }
  }
  throw new Stop(`${what}: npm kept asking for approval`)
}

const changesets = () => {
  const dir = join(root, ".changeset")
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md") && f !== "README.md")
    .map((f) => readFileSync(join(dir, f), "utf8"))
}

const releaseNew = async (name, home, registry, signal) => {
  const read = () =>
    documentOnNpm(registry, name, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      cache: "no-store",
    })
  /** The public document lags a little behind a publish. */
  const visible = async (ms) => {
    for (const deadline = Date.now() + ms; ;) {
      const doc = await read().catch(() => signal.throwIfAborted())
      if (doc?.versions?.["0.0.0"]) return true
      if (Date.now() >= deadline) return false
      await sleep(2000, undefined, { signal })
    }
  }

  const doc = await read()
  const plan = planNew({
    name,
    found: packages().find((p) => p.name === name),
    changesets: changesets(),
    versions: doc && (doc.versions ?? {}),
  })
  if (plan.stop) throw new Stop(plan.stop)

  const cwd = placeholder(name, home)
  const options = { cwd, env: npmEnv(home, registry), signal }
  const trusts = async () => {
    const list = parseTrustList(
      await withApproval(
        `read the trusted publisher of ${name}`,
        ["trust", "list", name],
        options,
      ),
    )
    if (!list.ok) throw new Stop(`npm trust list: ${list.reason}`)
    return list.entries.filter((e) => matchesTrust(e))
  }

  try {
    await signIn(options)
    let trusted = false
    if (plan.todo === "publish") {
      await withApproval(
        `publish the placeholder ${name}@0.0.0`,
        ["publish", "--access", "public", "--provenance=false"],
        options,
      )
      console.log(`${name}: placeholder 0.0.0 published`)
      // Not longer than this: the 5 minutes without two-factor are running.
      await visible(60_000)
    } else {
      console.log(`${name}: placeholder 0.0.0 is on npm already`)
      const old = await trusts()
      // npm drops a trust unused for 2 days but keeps listing it. One on a
      // younger package cannot be that old; any other makes way for a new one.
      const age = Date.now() - Date.parse(doc.time?.["0.0.0"])
      trusted = old.length > 0 && !(age > TRUST_LIFE_MS)
      if (!trusted)
        for (const { id } of old)
          await withApproval(
            `remove the expired trusted publisher of ${name}`,
            ["trust", "revoke", name, "--id", id],
            options,
          )
    }
    if (!trusted) {
      await withApproval(
        `add the trusted publisher of ${name}`,
        trustArgs(name),
        options,
      )
      console.log(`${name}: trusted publisher added`)
      if ((await trusts()).length === 0)
        throw new Stop("npm does not list the new trusted publisher")
    }
    if (!(await visible(5 * 60_000)))
      throw new Stop("npm does not show the placeholder yet")
    console.log(
      `${name}: ready, checked at npm. Release it within 2 days (merge the "Version packages" pull request), or npm drops the trusted publisher.`,
    )
  } finally {
    if (await signOut(options)) console.log("Signed out of npm.")
    else {
      process.exitCode = 1
      console.error(
        "release:new: signing out failed. Delete this session on npmjs.com, under Access Tokens.",
      )
    }
  }
}

const main = async (argv) => {
  const names = argv.filter((a) => a !== "--")
  if (names.length !== 1 || names[0].startsWith("-")) {
    console.error("Usage: pnpm release:new <package>")
    return 2
  }
  if (!/^(|0|false)$/i.test(process.env.CI ?? "")) {
    console.error("release:new: never in CI; npm needs a person to approve.")
    return 2
  }
  const version = npm(["--version"]).stdout.trim()
  if (!npmIsNew(version)) {
    console.error(
      `release:new: npm ${version || "(not found)"} is too old; npm trust needs 11.15.0 or later.`,
    )
    return 2
  }
  const registry = npm(["config", "get", "registry"]).stdout.trim()

  // Whoever reads this may go away first; signing out still has to happen.
  for (const out of [process.stdout, process.stderr]) out.on("error", () => {})
  const stopped = new AbortController()
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"])
    process.on(name, () => stopped.abort(new Stop(`stopped by ${name}`)))

  const home = mkdtempSync(join(tmpdir(), "npm-release-new-"))
  try {
    await releaseNew(names[0], home, registry, stopped.signal)
    return process.exitCode ?? 0
  } catch (e) {
    const why = stopped.signal.aborted ? stopped.signal.reason : e
    console.error(`release:new: ${redact(why.message)}.`)
    return 1
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
