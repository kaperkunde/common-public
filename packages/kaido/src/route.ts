import { fail, ok, statusFor, type Result } from "@kaperkunde/next-kit"
import {
  checkRateLimit,
  clientIpFromHeaders,
  isSameOrigin,
  refundRateLimit,
  type ClientIpOptions,
  type RateLimit,
} from "@kaperkunde/security"

import type { Kaido } from "./client"
import { MAX_BODY_BYTES, MAX_BODY_BYTES_WITH_LOGS, MAX_TEXT } from "./limits"
import { cleanText } from "./redact"
import {
  emailOf,
  pagePath,
  personId,
  personReport,
  type MetadataValue,
  type Person,
  type ReportLog,
} from "./report"

/**
 * "Report a problem" on a website: the handlers behind the form in
 * `@kaperkunde/kaido/react`, for a Next.js route file or anything else that
 * takes a `Request` and gives a `Response`.
 */

/** The body as sent. Anybody can write it: check a field before you use it. */
export type ReportBody = Record<string, unknown>

export type RouteMessages = {
  off: string
  crossSite: string
  empty: string
  tooLong: string
  /** The request is too large, where the route takes logs. */
  logsTooLong: string
  badEmail: string
  /** Kaido takes no anonymous report from this app, and no address was given. */
  needsEmail: string
  refused: string
  limited: string
  failed: string
}

const MESSAGES: RouteMessages = {
  off: "This site takes no reports at the moment.",
  crossSite: "Send this from the site itself.",
  empty: "Describe the problem first.",
  tooLong: "This text is too long for one report.",
  logsTooLong: "These logs are too long for one report.",
  badEmail: "Check the email address.",
  needsEmail: "Add your email address, so we can take your report.",
  refused: "We can't take this report.",
  limited: "That is the most we take at once. Try again later.",
  failed: "The report was not sent. Try again later.",
}

const HOUR = 60 * 60_000

export type ReportRouteOptions = {
  kaido: Kaido
  /**
   * Who is asking, from the app's own session. Null for nobody it knows: a
   * visitor, told apart by address. `body` is null for a GET.
   */
  who: (
    request: Request,
    body: ReportBody | null,
  ) => Promise<Person | null> | Person | null
  /** Reports taken from one person (10 an hour) and one address (40 an hour). */
  limits?: { person?: RateLimit; address?: RateLimit }
  /** How to find the caller's address, as `clientIpFromHeaders` takes it. */
  clientIp?: ClientIpOptions
  /** Context to send along: the app's version, say. */
  metadata?: (
    request: Request,
    body: ReportBody,
  ) => Record<string, MetadataValue | undefined>
  /** The app's own words to take out. When it throws, nothing is sent. */
  hide?: (
    request: Request,
    body: ReportBody,
  ) => Promise<readonly string[]> | readonly string[]
  /**
   * Take log files: `logs` in the body, a list of `{ name, text }`. Off by
   * default, as it lets anybody send 2 MiB at a time instead of 64 KiB.
   */
  logs?: boolean
  /** The page as a report may name it, for paths that hold a code. */
  page?: (path: string) => string | undefined
  /**
   * Whether the request may act for the person. `isSameOrigin`, which refuses
   * a client that is not a browser: an app with one lets its bearer token in here.
   */
  allow?: (request: Request) => boolean
  messages?: Partial<RouteMessages>
}

/** What the form asks first. */
export type ReportStatus = { enabled: boolean; signedIn: boolean }

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } })

/** The body as text, or null when it is longer than `max` bytes. */
const readBody = async (
  request: Request,
  max: number,
): Promise<string | null> => {
  if (!request.body) return ""
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = request.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return Buffer.concat(chunks).toString("utf8")
    size += value.byteLength
    if (size > max) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
}

const parse = (raw: string): ReportBody => {
  try {
    const body: unknown = JSON.parse(raw)
    if (body && typeof body === "object" && !Array.isArray(body))
      return body as ReportBody
  } catch {
    // Not JSON: as good as empty.
  }
  return {}
}

/** The logs in a body. What is not one is left out: the report still counts. */
const logsIn = (value: unknown): ReportLog[] =>
  Array.isArray(value)
    ? value.filter(
        (log): log is ReportLog =>
          typeof log?.name === "string" && typeof log.text === "string",
      )
    : []

export function createReportRoute(options: ReportRouteOptions): {
  GET: (request: Request) => Promise<Response>
  POST: (request: Request) => Promise<Response>
} {
  const { kaido, who, allow = isSameOrigin } = options
  const messages = { ...MESSAGES, ...options.messages }
  const perPerson = options.limits?.person ?? { max: 10, windowMs: HOUR }
  const perAddress = options.limits?.address ?? { max: 40, windowMs: HOUR }

  const file = async (request: Request): Promise<Result> => {
    if (!kaido.enabled) return fail("UNAVAILABLE", messages.off)
    if (!allow(request)) return fail("FORBIDDEN", messages.crossSite)

    const raw = await readBody(
      request,
      options.logs ? MAX_BODY_BYTES_WITH_LOGS : MAX_BODY_BYTES,
    )
    if (raw === null)
      return options.logs
        ? fail("INVALID", messages.logsTooLong, { field: "logs" })
        : fail("INVALID", messages.tooLong, { field: "text" })
    const body = parse(raw)
    const text = typeof body.text === "string" ? body.text : ""
    if (!cleanText(text))
      return fail("INVALID", messages.empty, { field: "text" })
    if (text.length > MAX_TEXT)
      return fail("INVALID", messages.tooLong, { field: "text" })
    const typed = typeof body.email === "string" ? body.email.trim() : ""
    if (typed && !emailOf(typed))
      return fail("INVALID", messages.badEmail, { field: "email" })

    const address = clientIpFromHeaders(request.headers, options.clientIp)
    const known = await who(request, body)
    // An account's address is the one it has, whatever the form says.
    const person: Person =
      known?.kind === "account"
        ? known
        : {
            kind: "visitor",
            id: known?.id ?? kaido.visitorId(address),
            email: typed || known?.email,
          }

    const hide = (await options.hide?.(request, body)) ?? []
    const path = pagePath(body.page)
    const page = path && options.page ? options.page(path) : path
    const metadata = options.metadata?.(request, body)

    // The person first: one at their limit does not use up their address's.
    const personKey = `kaido:person:${personId(person)}`
    if (!checkRateLimit(personKey, perPerson).allowed)
      return fail("RATE_LIMITED", messages.limited)
    if (!checkRateLimit(`kaido:address:${address}`, perAddress).allowed) {
      refundRateLimit(personKey)
      return fail("RATE_LIMITED", messages.limited)
    }

    // After the limits: redacting long logs takes a while.
    const report = personReport({
      person,
      text,
      page,
      metadata,
      hide,
      logs: options.logs ? logsIn(body.logs) : undefined,
    })
    const sent = await kaido.send(report)
    if (sent.ok) return ok()
    // Only the person's count is given back: while Kaido is down, the address
    // limit still holds.
    refundRateLimit(personKey)
    if (sent.code === "RATE_LIMITED") return fail(sent.code, messages.limited)
    if (sent.code === "FORBIDDEN")
      return report.email || person.kind === "account"
        ? fail("FORBIDDEN", messages.refused)
        : fail("INVALID", messages.needsEmail, { field: "email" })
    return fail("UNAVAILABLE", messages.failed)
  }

  return {
    /** Answers `ReportStatus`. */
    GET: async (request) => {
      const status: ReportStatus = {
        enabled: kaido.enabled,
        signedIn:
          kaido.enabled && (await who(request, null))?.kind === "account",
      }
      return json(status)
    },
    /** Takes `{ text, email?, page?, logs? }`; answers a `Result` without the issue. */
    POST: async (request) => {
      const result = await file(request)
      return json(result, result.ok ? 200 : statusFor(result.code))
    },
  }
}
