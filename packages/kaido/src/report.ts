import { createHash } from "node:crypto"
import { isIP } from "node:net"

import {
  MAX_EMAIL,
  MAX_LOG_NAME,
  MAX_LOGS,
  MAX_LOGS_BYTES,
  MAX_METADATA_KEY,
  MAX_METADATA_KEYS,
  MAX_METADATA_VALUE,
  MAX_REPORTER,
  MAX_TEXT,
} from "./limits"
import { clip, redact, redactLog } from "./redact"

export type MetadataValue = string | number | boolean | null

/** A log file that goes along with a report. */
export type ReportLog = { name: string; text: string }

/** `POST /api/v1/reports`, as Kaido takes it. Make one with a builder below. */
export type KaidoReport = {
  reporter: string
  text: string
  email?: string
  /** Kaido believes this: true only for an address the app has confirmed. */
  emailTrusted?: boolean
  /** The issue this answers; left out for a new report. */
  issueId?: number
  metadata?: Record<string, MetadataValue>
  /** At most 5, with 1 MiB of text together. A Kaido that refuses them gets the report without. */
  logs?: ReportLog[]
}

/** Who a person is, as the app's server worked it out; never as they say. */
export type Person =
  | {
      kind: "account"
      /** The app's stable id for them. */
      id: string
      email?: string | null
      /** The app has confirmed that the address is theirs. */
      emailConfirmed: boolean
    }
  | {
      /** Anybody without an account: a guest, a signed-out visitor. */
      kind: "visitor"
      id: string
      /** What they typed. Never trusted. */
      email?: string | null
    }

/** What every builder takes. */
export type ReportInput = {
  text: string
  /** The app's context: its version, say. Undefined values are left out. */
  metadata?: Record<string, MetadataValue | undefined>
  /** The app's own words to take out: names, messages, codes. */
  hide?: readonly string[]
  /**
   * Log files. The first 5 that are not empty go along, redacted as the text
   * is. Of logs longer than 1 MiB together, the ends are kept.
   */
  logs?: readonly ReportLog[]
}

/** As strict as Kaido, which refuses a whole report for an address it does not take. */
const EMAIL =
  /^(?!\.)(?!.*\.\.)[A-Za-z0-9_'+.-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/

/** The address when Kaido takes it, else undefined. */
export const emailOf = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined
  const email = value.trim()
  return email.length <= MAX_EMAIL && EMAIL.test(email) ? email : undefined
}

/** `kind:id`. An id that is an address, or too long, goes as its hash. */
const reporterId = (kind: string, id: string): string => {
  const whole = `${kind}:${id.trim()}`
  return whole.length <= MAX_REPORTER && !/@|%40/.test(id) && !isIP(id.trim())
    ? whole
    : `${kind}:${createHash("sha256").update(id).digest("hex").slice(0, 32)}`
}

/** The reporter id a person has in Kaido: also the one its webhooks name. */
export const personId = (person: Person): string =>
  reporterId(person.kind === "account" ? "user" : "visitor", person.id)

/** Ours first, so an app's own keys can neither replace nor crowd them out. */
const metadataOf = (
  own: Record<string, string | undefined>,
  { metadata = {}, hide }: ReportInput,
): Record<string, MetadataValue> => {
  const out = new Map<string, MetadataValue>()
  for (const [name, value] of [
    ...Object.entries(own),
    ...Object.entries(metadata),
  ]) {
    const key = clip(name, MAX_METADATA_KEY)
    if (value === undefined || out.has(key)) continue
    if (out.size === MAX_METADATA_KEYS) break
    out.set(
      key,
      typeof value === "string"
        ? clip(redact(value, hide), MAX_METADATA_VALUE)
        : value,
    )
  }
  return Object.fromEntries(out)
}

const textOf = ({ text, hide }: ReportInput) =>
  clip(redact(text, hide), MAX_TEXT)

/** `total` shared out: small sizes whole, the large ones as much as each other. */
const shareOut = (sizes: readonly number[], total: number): number[] => {
  const shares = sizes.map(() => 0)
  let left = total
  const smallestFirst = sizes
    .map((size, index) => ({ size, index }))
    .sort((a, b) => a.size - b.size)
  smallestFirst.forEach(({ size, index }, done) => {
    const share = Math.min(size, Math.floor(left / (sizes.length - done)))
    shares[index] = share
    left -= share
  })
  return shares
}

/** Nothing at all without logs: a Kaido that does not know them refuses the field. */
const logsOf = ({ logs = [], hide = [] }: ReportInput) => {
  const given = logs.filter(({ text }) => text.trim()).slice(0, MAX_LOGS)
  const shares = shareOut(
    given.map(({ text }) => Buffer.byteLength(text)),
    MAX_LOGS_BYTES,
  )
  const out = given
    .map(({ name, text }, index) => ({
      name: clip(redact(name, hide), MAX_LOG_NAME).trim() || "log",
      text: redactLog(text, hide, shares[index]!),
    }))
    .filter(({ text }) => text)
  return out.length > 0 ? { logs: out } : {}
}

/** A page's path, without the host, the query or the fragment; undefined for anything else. */
export const pagePath = (page: unknown): string | undefined => {
  if (typeof page !== "string") return undefined
  const path = page.trim().replace(/^https?:\/\/[^/?#]*/i, "")
  return /^\/(?!\/)/.test(path) ? path.split(/[?#]/)[0] : undefined
}

/**
 * What a person wrote. Only an account's confirmed address is marked
 * trusted; any other goes along as one nobody has confirmed. Without an
 * address the report is anonymous, which Kaido refuses unless the app's
 * settings there allow it.
 */
export const personReport = (
  input: ReportInput & { person: Person; page?: string },
): KaidoReport => {
  const { person } = input
  const email = emailOf(person.email)
  return {
    reporter: personId(person),
    text: textOf(input),
    ...(email
      ? {
          email,
          emailTrusted:
            person.kind === "account" && person.emailConfirmed === true,
        }
      : {}),
    metadata: metadataOf(
      { source: "person", page: pagePath(input.page) },
      input,
    ),
    ...logsOf(input),
  }
}

/**
 * What an AI agent wrote. Always anonymous, also when it works for a
 * signed-in person: the words are not theirs. `caller` (an account's id, say)
 * keeps the reports of different callers apart, so Kaido can limit or block one.
 */
export const agentReport = (
  input: ReportInput & { agent: string; caller?: string; model?: string },
): KaidoReport => ({
  reporter: reporterId(
    "agent",
    input.caller ? `${input.agent}:${input.caller}` : input.agent,
  ),
  text: textOf(input),
  metadata: metadataOf(
    { source: "agent", agent: input.agent, model: input.model },
    input,
  ),
  ...logsOf(input),
})

/**
 * What the app's own server noticed. Always anonymous. `problem` names it
 * ("mail-refused"), the same each time it happens. Sending it once and not on
 * every failure is up to the app.
 */
export const serverReport = (
  input: ReportInput & { problem: string; server?: string },
): KaidoReport => ({
  reporter: reporterId("server", input.server ?? "app"),
  text: textOf(input),
  metadata: metadataOf({ source: "server", problem: input.problem }, input),
  ...logsOf(input),
})
