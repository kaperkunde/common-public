// What npm-trust.mjs and npm-release-new.mjs both do on this machine and at the
// registry: the packages here, npm's public answer about one, the placeholder.

import { spawnSync } from "node:child_process"
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { REPO } from "./npm-trust-logic.mjs"

export const root = join(dirname(fileURLToPath(import.meta.url)), "..")

/** Runs npm to its end and returns what it printed. */
export const npm = (args, options = {}) => {
  const r = spawnSync("npm", args, { encoding: "utf8", ...options })
  return {
    status: r.status ?? 1,
    stdout: r.stdout ?? "",
    stderr: r.stderr ?? "",
  }
}

/** The public packages in packages/, as { name, version }. */
export const packages = () =>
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

/** The package's public document, or undefined when npm does not have it. */
export const documentOnNpm = async (registry, name, options) => {
  const res = await fetch(new URL(name.replace("/", "%2f"), registry), options)
  if (res.status === 404) return undefined
  if (!res.ok) throw new Error(`reading ${name} from npm: HTTP ${res.status}`)
  return res.json()
}

/** Makes a folder with a 0.0.0 placeholder of the package, ready to publish. */
export const placeholder = (name, parent = tmpdir()) => {
  const dir = mkdtempSync(join(parent, "npm-trust-"))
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
