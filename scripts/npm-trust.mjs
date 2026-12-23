#!/usr/bin/env node
// Gives every public package in packages/ a working npm trusted publisher
// (kaperkunde/common-public, release.yml). Run by hand in a terminal where you are
// logged in to npm (`npm login --auth-type=web`); only --check runs in CI. See
// README, "New package".
//
//   pnpm trust:setup                          add a trust to each package with a
//                                             version to release and no trust that
//                                             has worked yet
//   pnpm trust:setup --dry-run                print the plan; needs no login
//   pnpm trust:setup --first-publish <pkg>    publish a 0.0.0 placeholder first, for
//                                             a package npm does not have yet
//   pnpm trust:setup --renew <pkg>            delete this package's trust and add a new
//                                             one, whatever the plan says
//   node scripts/npm-trust.mjs --check        before a release: warn about packages
//                                             that may have no working trust
//
// npm keeps listing a trust that expired unused, so the plan comes from the public
// registry: a package that a trusted publisher has released is fine, and one whose
// version is out already has nothing to use a trust for. Any other gets a new trust
// beside the old one, which saves approvals but is untested at npm; its docs say to
// delete an expired trust first. That is done when npm refuses, and with --renew.
// Only trusts for this same workflow are revoked.
//
// Writes get the terminal itself, so npm does its own 2FA in the browser. With
// "skip for 5 minutes" ticked, the later `npm trust github` calls need no approval.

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
  parseTrustList,
  redact,
  releaseWarning,
  toRevoke,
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

/** Runs a command that writes, with the terminal, so npm can ask for 2FA. */
const npmWrite = (args, options = {}) =>
  npm(args, { stdio: "inherit", ...options }).status === 0

const ask = async (question) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return (await rl.question(question)).trim()
  } finally {
    rl.close()
  }
}

/**
 * Reads a package's trusts. The answer is on stdout, so npm cannot do the 2FA
 * itself here: show the address, then trade the approval for a one-time password.
 */
const listTrusts = async (name) => {
  const env = { ...process.env }
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = npm(["trust", "list", name, "--json"], { env })
    const need = authRequest(r.stdout, r.stderr)
    if (!need)
      return r.status === 0
        ? parseTrustList(r.stdout)
        : { ok: false, reason: redact(r.stderr).trim().split("\n")[0] }
    if (!need.authUrl || !need.doneUrl) break
    await ask(`Approve in the browser, then press Enter:\n  ${need.authUrl}\n`)
    const done = await fetch(need.doneUrl)
    if (done.status === 200) env.NPM_CONFIG_OTP = (await done.json()).token
  }
  return { ok: false, reason: "npm kept asking for approval" }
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
    .map(({ name, version }) => ({ name, version }))
    .sort((a, b) => a.name.localeCompare(b.name))

/** The package's versions on npm, or undefined when npm does not have it. */
const versionsOnNpm = async (name) => {
  const res = await fetch(new URL(name.replace("/", "%2f"), registry))
  if (res.status === 404) return undefined
  if (!res.ok) throw new Error(`reading ${name} from npm: HTTP ${res.status}`)
  return (await res.json()).versions ?? {}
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

const confirm = async (name) =>
  (await ask(
    `Publish a 0.0.0 placeholder of ${name} to npm? This cannot be undone. Type its name to go on: `,
  )) === name

const args = parseArgs(process.argv.slice(2))
if (args.error) {
  console.error(`npm-trust: ${args.error}`)
  process.exit(2)
}

const registry = npm(["config", "get", "registry"]).stdout.trim()
const all = packages()

// Only ever warns: a trust made just now is fine, and other packages must go out.
if (args.check) {
  for (const p of all) {
    try {
      const warning = releaseWarning({
        ...p,
        versions: await versionsOnNpm(p.name),
      })
      if (warning) console.log(`::warning title=npm trust::${warning}`)
    } catch (e) {
      console.log(`npm-trust: ${p.name} not checked (${e.message})`)
    }
  }
  process.exit(0)
}

const npmVersion = npm(["--version"]).stdout.trim()
if (!npmIsNew(npmVersion)) {
  console.error(
    `npm-trust: npm ${npmVersion || "(not found)"} is too old; npm trust needs 11.15.0 or later.`,
  )
  process.exit(2)
}

for (const wanted of [...args.firstPublish, ...args.renew]) {
  if (!all.some((p) => p.name === wanted)) {
    console.error(`npm-trust: ${wanted} is not a public package in packages/.`)
    process.exit(2)
  }
}

// Plan first: only public reads. A failed one stops before anything is written.
const plan = []
for (const { name, version } of all) {
  try {
    const versions = await versionsOnNpm(name)
    const renew = args.renew.includes(name)
    const action = decide({ version, versions, renew })
    plan.push({ name, action })
  } catch (e) {
    console.error(`npm-trust: ${e.message}`)
    process.exit(1)
  }
}

const planned = {
  ok: () => "released by its trust before",
  waits: () => "will skip (no new version to release; its trust would expire)",
  add: () => "will add a new trust",
  renew: () => "will revoke its trust, then add a new one",
  "first-publish": (name) =>
    args.firstPublish.includes(name)
      ? "will publish placeholder 0.0.0, then add trust"
      : "will skip (not on npm; use --first-publish)",
}
console.log(
  `Plan for ${all.length} packages${args.dryRun ? " (dry run)" : ""}:`,
)
for (const p of plan) console.log(`  ${p.name}: ${planned[p.action](p.name)}`)

const toPublish = plan.filter(
  (p) => p.action === "first-publish" && args.firstPublish.includes(p.name),
)
const toAdd = plan.filter((p) => p.action === "add")
const toRenew = plan.filter((p) => p.action === "renew")
if (args.dryRun || toPublish.length + toAdd.length + toRenew.length === 0)
  process.exit(0)

if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error("npm-trust: npm asks for 2FA; run this in a real terminal.")
  process.exit(3)
}

const failed = []
const fail = (name, why) => {
  failed.push(name)
  console.log(`${name}: failed (${why})`)
}

// All placeholders first, so that the trusts follow each other in one approval.
for (const p of toPublish) {
  if (!(await confirm(p.name))) {
    console.log(`${p.name}: skipped (not confirmed)`)
    continue
  }
  const dir = placeholder(p.name)
  try {
    if (
      npmWrite(["publish", "--access", "public", "--provenance=false"], {
        cwd: dir,
      })
    )
      toAdd.push(p)
    else fail(p.name, "placeholder not published")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (toAdd.length > 0)
  console.log(
    '\nWhen npm asks for approval, tick "skip two-factor authentication for the next 5 minutes": it then covers every package below.\n',
  )
for (const [i, p] of toAdd.entries()) {
  if (i > 0) await sleep(2000)
  if (npmWrite(trustArgs(p.name))) console.log(`${p.name}: added`)
  else toRenew.push(p)
}

// Asked for, or npm refused a second trust: the old one for this workflow goes.
for (const { name, action } of toRenew) {
  const list = await listTrusts(name)
  const { ids = [], note } = toRevoke(list)
  // With --renew, no old trust is fine: then this only adds one.
  if (note && !(action === "renew" && list.ok)) fail(name, note)
  else if (!ids.every((id) => npmWrite(["trust", "revoke", name, "--id", id])))
    fail(name, "the old trust could not be revoked")
  else if (!npmWrite(trustArgs(name)))
    fail(name, "no new trust was added; run this again with --renew")
  else console.log(`${name}: renewed`)
}
process.exit(failed.length > 0 ? 1 : 0)
