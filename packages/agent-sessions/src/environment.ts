import { holdsSecret } from "./secrets"
import { Refusal } from "./errors"
import { isTitle } from "./rules"
import { checkRepos } from "./start"
import type { EnvironmentSpec, Tool } from "./types"

/** What create_environment checks before anything is sent. */

export const MAX_ENVIRONMENT_NAME = 100
export const MAX_SETUP_SCRIPT = 20_000
export const MAX_TOOLCHAIN = 10
export const MAX_ALLOWED_HOSTS = 20
export const MAX_ENVIRONMENT_REPOS = 10

const TOOL_NAME = /^[A-Za-z][A-Za-z0-9+._-]{0,39}$/
const TOOL_VERSION = /^[0-9]{1,8}(?:\.[0-9]{1,8}){0,3}$/
/** An exact DNS name: no scheme, port, wildcard or address. */
const HOST =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/
/** Names that only mean something inside a network. */
const INTERNAL = /\.(?:local|localhost|internal|lan|home|arpa)$/
/** Characters that do not show (a tab and a line break do). */
const UNSEEN = /[^\P{Cc}\t\n]|\p{Cf}/u
/** Checksums, which a script that pins its downloads is meant to hold. */
const CHECKSUM =
  /\b(?:[0-9a-f]{128}|[0-9a-f]{96}|[0-9a-f]{64}|[0-9a-f]{40})\b/gi

/** An environment as a caller asks for it, checked and made ready to make. */
export function environmentSpec(asked: {
  name: string
  setupScript?: string
  toolchain?: { name: string; version: string; check?: string }[]
  defaultHosts?: boolean
  allowedHosts?: string[]
  repos?: string[]
}): EnvironmentSpec {
  const name = asked.name.trim()
  if (!isTitle(asked.name) || name.length > MAX_ENVIRONMENT_NAME)
    throw new Refusal(
      `The name is one line of visible characters, at most ${MAX_ENVIRONMENT_NAME}.`,
    )
  // A session that names no environment starts in the one named Default.
  if (name.toLowerCase() === "default")
    throw new Refusal(
      "Default is the account's own environment, which every session without one of its own starts in: choose another name.",
    )

  const setupScript = (asked.setupScript ?? "").trim()
  if (setupScript.length > MAX_SETUP_SCRIPT)
    throw new Refusal(
      `The setup script is at most ${MAX_SETUP_SCRIPT} characters.`,
    )
  const shebang = /^#!.*/.exec(setupScript)?.[0]
  if (shebang !== undefined && !/\b(?:ba)?sh\b/.test(shebang))
    throw new Refusal("The setup script is a bash script.")

  const toolchain: Tool[] = (asked.toolchain ?? []).map((tool) => {
    if (!TOOL_NAME.test(tool.name) || !TOOL_VERSION.test(tool.version))
      throw new Refusal(
        "Each tool of the toolchain has a name like swift and a version of numbers and dots, like 6.4.",
      )
    const check = tool.check?.trim() || `${tool.name} --version`
    if (!isTitle(check) || check.length > 200)
      throw new Refusal(
        "A tool's check is a one-line command, at most 200 characters.",
      )
    return { name: tool.name, version: tool.version, check }
  })
  if (toolchain.length > MAX_TOOLCHAIN)
    throw new Refusal(`The toolchain is at most ${MAX_TOOLCHAIN} tools.`)

  for (const text of [name, setupScript, ...toolchain.map((t) => t.check)]) {
    if (UNSEEN.test(text))
      throw new Refusal(
        "The setup script has characters that do not show (control, bidi or zero-width characters, or Windows line ends): take them out.",
      )
    if (holdsSecret(text.replace(CHECKSUM, "")))
      throw new Refusal(
        "The setup holds something that looks like a credential. An environment keeps its setup in plain text, and this service passes no secrets on to one: leave it out, and have the owner add it where the provider keeps secrets.",
      )
  }

  const allowedHosts = [
    ...new Set((asked.allowedHosts ?? []).map((h) => h.toLowerCase())),
  ]
  if (allowedHosts.length > MAX_ALLOWED_HOSTS)
    throw new Refusal(`At most ${MAX_ALLOWED_HOSTS} hosts can be allowed.`)
  for (const host of allowedHosts)
    if (!HOST.test(host) || INTERNAL.test(host))
      throw new Refusal(
        `Allowed hosts are exact public host names, like downloads.example.com, with no scheme, port, wildcard or address: ${JSON.stringify(host).slice(0, 80)} is not one.`,
      )

  checkRepos(asked.repos ?? [])
  // GitHub names are compared without case; the first spelling is kept.
  const seen = new Set<string>()
  const repos = (asked.repos ?? []).filter((repo) => {
    const key = repo.toLowerCase()
    return !seen.has(key) && seen.add(key)
  })
  if (repos.length > MAX_ENVIRONMENT_REPOS)
    throw new Refusal(
      `An environment holds at most ${MAX_ENVIRONMENT_REPOS} repositories.`,
    )

  return {
    name,
    setupScript,
    toolchain,
    ...(repos.length > 0 ? { repos } : {}),
    network: { defaultHosts: asked.defaultHosts !== false, allowedHosts },
  }
}

function quoted(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`
}

/**
 * The setup script with a check of each tool after it: it fails, saying
 * why, when a tool is missing or its check does not print the version
 * asked for (6.4 is met by 6.4 and 6.4.1, not by 6.40 or 16.4). The
 * script runs in a subshell, so an `exit 0` of its own skips no check.
 * Null when there is nothing to run.
 */
export function setupWithChecks(spec: EnvironmentSpec): string | null {
  const { setupScript, toolchain } = spec
  if (toolchain.length === 0) return setupScript || null
  const lines = ["#!/bin/bash"]
  if (setupScript)
    lines.push(
      "(",
      setupScript,
      ")",
      "status=$?",
      'if [ "$status" -ne 0 ]; then exit "$status"; fi',
    )
  lines.push(
    "check_tool() {",
    '  local out; out="$(bash -c "$3" 2>&1)" || { echo "$1: \\"$3\\" failed: $out" >&2; exit 1; }',
    '  if ! grep -Eq "(^|[^0-9.])${2//./\\\\.}([^0-9]|$)" <<<"$out"; then echo "$1: wanted $2, found: $out" >&2; exit 1; fi',
    '  echo "$1 $2: ok"',
    "}",
    ...toolchain.map(
      (t) =>
        `check_tool ${quoted(t.name)} ${quoted(t.version)} ${quoted(t.check)}`,
    ),
  )
  return `${lines.join("\n")}\n`
}
