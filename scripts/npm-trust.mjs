#!/usr/bin/env node
// Adds npm trusted publishing (kaperkunde/common-public, release.yml) to every
// public package in packages/. Run by hand from a machine where you are logged
// in to npm (`npm login --auth-type=web`); never from CI. See README, "New package".
//
//   pnpm trust:setup                          add what is missing
//   pnpm trust:setup --dry-run                print the plan, call nothing that writes
//   pnpm trust:setup --first-publish <pkg>    publish a 0.0.0 placeholder first, for
//                                             a package npm does not have yet
//
// An existing trust is never changed or revoked. An unclear answer stops the run.
//
// npm asks for a one-time password (web 2FA) even for `trust list`. In a real
// terminal npm waits for you to approve in the browser; with "skip for 5 minutes"
// ticked, every later call goes through, so the reads and the writes share one
// approval. Run from anything else, npm answers an EOTP error instead: the
// script prints its authUrl once and stops, telling you to run it in a terminal.
// Only npm's stdout is read; "npm notice" lines are ignored.

import { spawnSync } from "node:child_process"
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { createInterface } from "node:readline/promises"
import { fileURLToPath } from "node:url"
import {
  REPO,
  authRequest,
  decide,
  npmIsNew,
  parseArgs,
  parseTrustCreated,
  parseTrustList,
  redact,
  trustArgs,
} from "./npm-trust-logic.mjs"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const npm = (args, options = {}) => {
  const r = spawnSync("npm", args, { encoding: "utf8", ...options })
  return {
    status: r.status ?? 1,
    stdout: r.stdout ?? "",
    stderr: r.stderr ?? "",
  }
}

const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY)
const announced = new Set()

/**
 * Runs npm, and when it wants a one-time password: prints the approval address
 * once and, in a terminal, waits for Enter and tries again; otherwise stops and
 * says to run the script in a real terminal.
 */
const npmAuthed = async (args, options = {}) => {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = npm(args, {
      stdio: ["inherit", "pipe", interactive ? "inherit" : "pipe"],
      ...options,
    })
    const need = authRequest(r.stdout, r.stderr)
    if (!need) return r
    const url = need.authUrl ?? "(npm gave no address; use your authenticator)"
    if (!announced.has(url)) {
      announced.add(url)
      console.error(`npm-trust: npm needs your approval (2FA). Open:\n  ${url}`)
      console.error(
        'Tick "skip 2FA for 5 minutes" so the other calls go through.',
      )
    }
    if (!interactive) {
      console.error(
        "npm-trust: run this in a real terminal (npm waits for the approval there), then again.",
      )
      process.exit(3)
    }
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    try {
      await rl.question("Press Enter once approved: ")
    } finally {
      rl.close()
    }
  }
  return { status: 1, stdout: "", stderr: "npm kept asking for approval" }
}

const packages = () =>
  readdirSync(join(root, "packages"))
    .map((dir) => {
      try {
        return JSON.parse(
          readFileSync(join(root, "packages", dir, "package.json"), "utf8"),
        )
      } catch {
        return undefined
      }
    })
    .filter((p) => p && p.name && !p.private)
    .map((p) => p.name)
    .sort()

/** true / false, or throws when npm's answer is neither "exists" nor E404. */
const existsOnNpm = (name) => {
  const r = npm(["view", name, "name", "--json"])
  if (r.status === 0) return true
  if (/E404|404 Not Found/.test(r.stderr + r.stdout)) return false
  throw new Error(
    `npm view ${name} failed: ${redact(r.stderr).trim().split("\n")[0]}`,
  )
}

const placeholder = (name) => {
  const dir = mkdtempSync(join(tmpdir(), "npm-trust-"))
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify(
      {
        name,
        version: "0.0.0",
        description:
          "Placeholder so trusted publishing can be set up; the first real release replaces it.",
        license: "MIT",
        repository: { type: "git", url: `git+https://github.com/${REPO}.git` },
      },
      null,
      2,
    ),
  )
  return dir
}

const confirm = async (name) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const a = await rl.question(
      `Publish a 0.0.0 placeholder of ${name} to npm? This cannot be undone. Type its name to go on: `,
    )
    return a.trim() === name
  } finally {
    rl.close()
  }
}

const args = parseArgs(process.argv.slice(2))
if (args.error) {
  console.error(`npm-trust: ${args.error}`)
  process.exit(2)
}

const version = npm(["--version"]).stdout.trim()
if (!npmIsNew(version)) {
  console.error(
    `npm-trust: npm ${version || "(not found)"} is too old; npm trust needs 11.15.0 or later.`,
  )
  process.exit(2)
}

const names = packages()
for (const wanted of args.firstPublish) {
  if (!names.includes(wanted)) {
    console.error(`npm-trust: ${wanted} is not a public package in packages/.`)
    process.exit(2)
  }
}

// Plan first: only reads. An unclear answer stops before anything is created.
const plan = []
for (const name of names) {
  let exists
  try {
    exists = existsOnNpm(name)
  } catch (e) {
    console.error(`npm-trust: ${e.message}`)
    process.exit(1)
  }
  let list
  if (exists) {
    const r = await npmAuthed(["trust", "list", name, "--json"])
    list =
      r.status === 0
        ? parseTrustList(r.stdout)
        : {
            ok: false,
            reason:
              redact(r.stderr).trim().split("\n")[0] || "trust list failed",
          }
  }
  plan.push({ name, ...decide({ exists, list }) })
}

const unclear = plan.filter((p) => p.action === "unclear")
if (unclear.length > 0) {
  for (const p of unclear) console.error(`${p.name}: unclear (${p.note})`)
  console.error("npm-trust: stopping before anything is written.")
  process.exit(1)
}

console.log(
  `Plan for ${names.length} packages${args.dryRun ? " (dry run)" : ""}:`,
)
for (const p of plan) {
  const what =
    p.action === "ok"
      ? "trusted already"
      : p.action === "add"
        ? "will add trust"
        : p.action === "differs"
          ? `will skip (${p.note})`
          : args.firstPublish.includes(p.name)
            ? "will publish placeholder 0.0.0, then add trust"
            : "will skip (not on npm; use --first-publish)"
  console.log(`  ${p.name}: ${what}`)
}
if (args.dryRun) process.exit(0)

let failed = false
let wrote = false
const pause = async () => {
  if (wrote) await sleep(2000)
  wrote = true
}
const addTrust = async (name) => {
  await pause()
  const r = await npmAuthed(trustArgs(name))
  if (r.status !== 0)
    throw new Error(
      redact(r.stderr || r.stdout)
        .trim()
        .split("\n")
        .slice(0, 3)
        .join(" | "),
    )
  const made = parseTrustCreated(r.stdout)
  if (!made.ok)
    console.log(
      `${name}: npm's answer was not recognised; check npm trust list`,
    )
}

for (const p of plan) {
  try {
    if (p.action === "ok") {
      console.log(`${p.name}: trusted already`)
    } else if (p.action === "differs") {
      console.log(`${p.name}: skipped (${p.note})`)
    } else if (p.action === "add") {
      await addTrust(p.name)
      console.log(`${p.name}: added`)
    } else if (!args.firstPublish.includes(p.name)) {
      console.log(
        `${p.name}: skipped (not on npm; run with --first-publish ${p.name})`,
      )
    } else if (!(await confirm(p.name))) {
      console.log(`${p.name}: skipped (not confirmed)`)
    } else {
      const dir = placeholder(p.name)
      try {
        await pause()
        const r = await npmAuthed(
          ["publish", "--access", "public", "--provenance=false"],
          { cwd: dir },
        )
        if (r.status !== 0)
          throw new Error(
            redact(r.stderr || r.stdout)
              .trim()
              .split("\n")
              .slice(0, 3)
              .join(" | "),
          )
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
      await addTrust(p.name)
      console.log(`${p.name}: added (after placeholder publish)`)
    }
  } catch (e) {
    failed = true
    console.log(`${p.name}: failed (${e.message})`)
  }
}
process.exit(failed ? 1 : 0)
