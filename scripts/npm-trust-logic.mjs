// The pure half of npm-trust.mjs: reading `npm trust list --json` and deciding
// what to do for one package. No process, no network, no files.

export const REPO = "kaperkunde/common-public"
export const WORKFLOW = "release.yml"
export const MIN_NPM = [11, 15, 0]

/** True when `version` ("11.21.1") is at least `min` ([11, 15, 0]). */
export const npmIsNew = (version, min = MIN_NPM) => {
  const parts = String(version)
    .trim()
    .split(".")
    .map((p) => Number.parseInt(p, 10))
  if (parts.length < 3 || parts.some(Number.isNaN)) return false
  for (let i = 0; i < 3; i++) {
    if (parts[i] !== min[i]) return parts[i] > min[i]
  }
  return true
}

const LIST_KEYS = [
  "trust",
  "trusts",
  "trustedPublishers",
  "publishers",
  "configs",
  "configurations",
  "data",
  "items",
  "results",
]

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v)

const first = (o, keys) => {
  for (const k of keys) if (typeof o[k] === "string" && o[k] !== "") return o[k]
  return undefined
}

/** Reads one entry of the list into { provider, repository, file, environment }. */
export const normalizeEntry = (raw) => {
  if (!isObject(raw)) return undefined
  const provider = first(raw, ["type", "provider", "kind"])
  const repository = first(raw, ["repository", "repo", "slug"])
  const file = first(raw, [
    "file",
    "workflow",
    "workflowFile",
    "workflow_file",
    "filename",
  ])
  const environment = first(raw, ["environment", "env"])
  if (!provider && !repository && !file) return undefined
  return {
    provider: provider?.toLowerCase(),
    repository,
    file,
    environment,
  }
}

/**
 * Reads the stdout of `npm trust list <pkg> --json`.
 * Returns { ok: true, entries } or { ok: false, reason }. An answer that is not
 * clearly a list (or an empty answer) is never guessed at.
 */
export const parseTrustList = (stdout) => {
  const text = String(stdout ?? "").trim()
  if (text === "") return { ok: false, reason: "empty answer" }
  let data
  try {
    data = JSON.parse(text)
  } catch {
    return { ok: false, reason: "not JSON" }
  }
  let list
  if (Array.isArray(data)) list = data
  else if (isObject(data)) {
    const key = LIST_KEYS.find((k) => Array.isArray(data[k]))
    if (key) list = data[key]
    else if (normalizeEntry(data)) list = [data]
    else if (Object.keys(data).length === 0) list = []
  }
  if (!list) return { ok: false, reason: "unrecognised JSON shape" }
  const entries = []
  for (const raw of list) {
    const entry = normalizeEntry(raw)
    if (!entry) return { ok: false, reason: "unrecognised entry" }
    entries.push(entry)
  }
  return { ok: true, entries }
}

const sameFile = (a, b) => (a ?? "").split("/").pop() === b

/** Does this entry trust the repository's release workflow, with no environment? */
export const matchesTrust = (entry, repo = REPO, file = WORKFLOW) =>
  entry.provider === "github" &&
  (entry.repository ?? "").toLowerCase() === repo.toLowerCase() &&
  sameFile(entry.file, file) &&
  !entry.environment

/**
 * What to do for one package.
 * state: { exists: boolean, list?: parseTrustList result }
 * Returns { action: "ok" | "add" | "first-publish" | "differs" | "unclear", note? }.
 * "first-publish" means the package is not on npm: publish a placeholder, then add.
 */
export const decide = ({ exists, list }) => {
  if (!exists) return { action: "first-publish" }
  if (!list || !list.ok) {
    return { action: "unclear", note: list?.reason ?? "no answer" }
  }
  const githubs = list.entries.filter((e) => e.provider === "github")
  if (list.entries.some((e) => matchesTrust(e))) return { action: "ok" }
  if (githubs.length > 0) {
    return {
      action: "differs",
      note: "a different GitHub trust exists; left alone",
    }
  }
  if (list.entries.length > 0) {
    return {
      action: "differs",
      note: "a trust of another kind exists; left alone",
    }
  }
  return { action: "add" }
}

/** The argument list for adding the trust, never including the environment. */
export const trustArgs = (pkg, repo = REPO, file = WORKFLOW) => [
  "trust",
  "github",
  pkg,
  "--repo",
  repo,
  "--file",
  file,
  "--allow-publish",
  "--yes",
]

/** Strips anything that looks like an npm token from text meant for a screen. */
export const redact = (text) =>
  String(text)
    .replace(/npm_[A-Za-z0-9]{20,}/g, "[redacted]")
    .replace(/(_authToken\s*=\s*)\S+/g, "$1[redacted]")
    .replace(/(Bearer\s+)\S+/gi, "$1[redacted]")

/** Reads the command line: { dryRun, firstPublish: string[], error? }. */
export const parseArgs = (argv) => {
  const out = { dryRun: false, firstPublish: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--dry-run") out.dryRun = true
    else if (a === "--first-publish") {
      const name = argv[++i]
      if (!name || name.startsWith("--"))
        return { ...out, error: "--first-publish needs a package name" }
      out.firstPublish.push(name)
    } else return { ...out, error: `unknown argument ${a}` }
  }
  return out
}
