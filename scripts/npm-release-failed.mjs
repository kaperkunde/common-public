#!/usr/bin/env node
// After a failed release: for each package whose version did not go out, what npm
// says publicly about its history. Run by release.yml.
//
// `changeset publish` runs `pnpm publish --json`, which says nothing about the OIDC
// token exchange, and pnpm keeps no log. Asking again would mean a second sign-in, so
// this uses no credential and prints only names, versions and yes or no.

import { spawnSync } from "node:child_process"
import { failedRelease } from "./npm-trust-logic.mjs"
import { documentOnNpm, npm, packages, root } from "./npm-trust-shared.mjs"

// changesets tags what it published; npm's public answer can lag behind that.
const git = spawnSync("git", ["tag", "--list"], { cwd: root, encoding: "utf8" })
const tags = new Set((git.stdout ?? "").split("\n"))

const registry = npm(["config", "get", "registry"]).stdout.trim()
let quiet = true
for (const p of packages()) {
  let line
  try {
    line = failedRelease({
      ...p,
      tagged: tags.has(`${p.name}@${p.version}`),
      versions: (await documentOnNpm(registry, p.name))?.versions,
    })
  } catch {
    line = `${p.name}@${p.version}: could not be checked on npm`
  }
  if (line) {
    quiet = false
    console.log(line)
  }
}
if (quiet)
  console.log("Every package's version is out: the failure is not a publish.")
else
  console.log(
    "The error code of a refused publish is in the step that published. pnpm does not report the sign-in exchange with npm.",
  )
