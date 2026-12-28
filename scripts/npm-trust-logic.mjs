// The pure half of npm-trust.mjs: reading npm's answers and deciding what to do
// for one package. No process, no network, no files.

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

/**
 * Reads the JSON in what npm printed on stdout. npm may put "npm notice ..."
 * lines around it (for example the one about bypassing 2FA); those are not part
 * of the answer. Returns { ok: true, data } or { ok: false, reason }.
 */
export const readNpmJson = (stdout) => {
  const lines = String(stdout ?? "")
    .split(/\r?\n/)
    .filter((l) => !/^\s*npm (notice|warn|info|http)\b/i.test(l))
  const text = lines.join("\n").trim()
  if (text === "") return { ok: false, reason: "empty answer" }
  try {
    return { ok: true, data: JSON.parse(text) }
  } catch {
    // Something else may precede the JSON: try from its first line.
  }
  const start = lines.findIndex((l) => /^\s*[[{]/.test(l))
  if (start >= 0) {
    try {
      return { ok: true, data: JSON.parse(lines.slice(start).join("\n")) }
    } catch {
      // fall through
    }
  }
  return { ok: false, reason: "not JSON" }
}

/**
 * The error in what `npm ... --json` printed, or undefined. `npm trust github`
 * prints what it is about to add first, so the error is the last object.
 */
export const npmError = (text) => {
  const all = String(text ?? "")
  for (const part of [all, all.slice(all.lastIndexOf("\n{") + 1)]) {
    const r = readNpmJson(part)
    if (r.ok && isObject(r.data))
      return isObject(r.data.error) ? r.data.error : r.data
  }
  return undefined
}

/**
 * Does npm's answer say it needs a one-time password (web 2FA)? Non-interactive
 * npm answers {"error":{"code":"EOTP","authUrl":...}} instead of waiting.
 * Returns { authUrl?: string, doneUrl?: string } or undefined. Reads stdout and then stderr.
 */
export const authRequest = (stdout, stderr = "") => {
  for (const text of [stdout, stderr]) {
    const err = npmError(text)
    if (err?.code === "EOTP") {
      return {
        authUrl: first(err, ["authUrl"]),
        doneUrl: first(err, ["doneUrl"]),
      }
    }
  }
  return undefined
}

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v)

const first = (o, keys) => {
  for (const k of keys) if (typeof o[k] === "string" && o[k] !== "") return o[k]
  return undefined
}

/** Reads one entry of the list into { id, provider, repository, file, environment }. */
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
    id: first(raw, ["id"]),
    provider: provider?.toLowerCase(),
    repository,
    file,
    environment,
  }
}

/**
 * Reads the stdout of a `npm trust list <pkg> --json` that exited 0: nothing at
 * all when the package has no trust, else one JSON object per trust, one after
 * the other. Returns { ok: true, entries } or { ok: false, reason }; anything
 * else is never guessed at.
 */
export const parseTrustList = (stdout) => {
  if (authRequest(stdout))
    return { ok: false, reason: "needs a one-time password" }
  const text = String(stdout ?? "")
    .split(/\r?\n/)
    .filter((l) => !/^\s*npm (notice|warn|info|http)\b/i.test(l))
    .join("\n")
    .trim()
  if (text === "") return { ok: true, entries: [] }
  let list
  try {
    // npm indents, so only a whole object ends and starts at column 0.
    list = JSON.parse(`[${text.replace(/^\}\s*^\{/gm, "},{")}]`).flat()
  } catch {
    return { ok: false, reason: "not JSON" }
  }
  const entries = list.map(normalizeEntry)
  if (entries.includes(undefined))
    return { ok: false, reason: "unrecognised entry" }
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
 * Has a trusted publisher ever released this package? `versions` is that field
 * of the registry's public document. npm drops a trust that has not published
 * within 2 days of being made, but keeps listing it; one release makes it last.
 * So this, and not the list, says whether a trust works.
 */
export const releasedByTrust = (versions) =>
  Object.values(versions ?? {}).some((v) =>
    Boolean(v?._npmUser?.trustedPublisher),
  )

/**
 * What to do for one package; `version` is the one in its package.json and
 * `versions` is undefined when npm does not have the package. Returns
 * "first-publish" (a placeholder, then a trust), "renew", "ok", "add", or
 * "waits": nothing to release now, so a new trust would expire unused.
 */
export const decide = ({ version, versions, renew = false }) => {
  if (!versions) return "first-publish"
  if (renew) return "renew"
  if (releasedByTrust(versions)) return "ok"
  return versions[version] ? "waits" : "add"
}

/**
 * Given the parsed list, which old trusts must go before a new one is added?
 * Only trusts for this same workflow are ever revoked.
 * Returns { ids } or { note } when there is nothing to revoke.
 */
export const toRevoke = (list) => {
  if (!list.ok) return { note: `npm trust list: ${list.reason}` }
  const ids = list.entries
    .filter((e) => e.id && matchesTrust(e))
    .map((e) => e.id)
  if (ids.length > 0) return { ids }
  return {
    note:
      list.entries.length > 0
        ? "a different trust exists; left alone"
        : "npm lists no trust to revoke",
  }
}

/**
 * The warning for a package whose next release may have no working trust, or
 * undefined. A trust made in the last 2 days works but cannot be told apart.
 */
export const releaseWarning = ({ name, version, versions }) => {
  if (versions?.[version] || releasedByTrust(versions)) return undefined
  const setup = versions
    ? "pnpm trust:setup"
    : `pnpm trust:setup --first-publish ${name}`
  return `${name}@${version} would be this package's first release by trusted publishing. If it fails with E404, its trust is missing or expired: run "${setup}", then re-run this job.`
}

/**
 * After a failed release: the line about a package whose version is not out, or
 * undefined. `tagged` is whether this run published it. Only names, versions and
 * yes or no, so that it is safe in a public log.
 */
export const failedRelease = ({ name, version, versions, tagged }) => {
  if (tagged || versions?.[version]) return undefined
  const history = !versions
    ? "npm does not have this package"
    : releasedByTrust(versions)
      ? "a trusted publisher has released it before"
      : "no trusted publisher has ever released it, so its trust may be missing or expired"
  return `${name}@${version}: not published; ${history}`
}

/**
 * What `pnpm release:new` has to do for a package: { todo: "publish" | "trust" }
 * or { stop: why }. `found` is its { name, version } in packages/, `changesets`
 * are the texts in .changeset/, `versions` is undefined when npm lacks it.
 */
export const planNew = ({ name, found, changesets, versions }) => {
  if (!found) return { stop: `${name} is not a public package in packages/` }
  const waiting = changesets.some((text) => changesetNames(text).includes(name))
  if (!waiting && found.version === "0.0.0")
    return {
      stop: `${name} has nothing to release: no changeset names it and its version is 0.0.0. Run "pnpm changeset" first`,
    }
  if (!versions) return { todo: "publish" }
  // Only the placeholder: an earlier run got this far.
  if (Object.keys(versions).join() === "0.0.0") return { todo: "trust" }
  return {
    stop: `${name} is on npm already. For its trusted publisher, use "pnpm trust:setup"`,
  }
}

/** The packages a changeset gives a new version. */
export const changesetNames = (text) => {
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? ""
  return [
    ...head.matchAll(
      /^\s*(["']?)([^"'\s:]+)\1\s*:\s*["']?(?:major|minor|patch)\b/gm,
    ),
  ].map((m) => m[2])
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

/** Reads the command line: { check, dryRun, firstPublish, renew, error? }. */
export const parseArgs = (argv) => {
  const out = { check: false, dryRun: false, firstPublish: [], renew: [] }
  const lists = { "--first-publish": out.firstPublish, "--renew": out.renew }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--check") out.check = true
    else if (a === "--dry-run") out.dryRun = true
    else if (Object.hasOwn(lists, a)) {
      const name = argv[++i]
      if (!name || name.startsWith("--"))
        return { ...out, error: `${a} needs a package name` }
      lists[a].push(name)
    } else return { ...out, error: `unknown argument ${a}` }
  }
  return out
}
