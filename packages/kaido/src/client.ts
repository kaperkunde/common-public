import { createHmac, randomUUID } from "node:crypto"

import { fail, ok, type BaseErrorCode, type Result } from "@kaperkunde/next-kit"

import type { KaidoReport } from "./report"

/**
 * The client for Kaido's intake (kaperkunde/kaido, docs/intake-api.md).
 * Server side only: the key must not reach a browser. `send` never throws,
 * and neither its log lines nor its messages hold the key, the text or the
 * words of Kaido's answer.
 */

const OUTCOMES = ["new", "merged", "maybe_duplicate", "reply"] as const
export type KaidoOutcome = (typeof OUTCOMES)[number]

/** Kaido has it. Null where its answer could not be read. */
export type Filed = {
  id: string | null
  /** The number of the issue it is on. */
  issue: number | null
  outcome: KaidoOutcome | null
  /** How many of the report's logs it stored. Left out when it does not say. */
  logs?: number
}

export type KaidoOptions = {
  /** Where Kaido is: https, or http on this machine. */
  url: string | undefined
  /** The app's intake key. Without one the client is off. */
  key: string | undefined
  /** How long one try may take. 5 s. */
  timeoutMs?: number
  /** How long all tries and the waits between them may take. 15 s. */
  deadlineMs?: number
  /** How often to try in all. 3. */
  tries?: number
  /** Bring your own fetch (tests: `@kaperkunde/kaido/testing`). */
  fetch?: typeof fetch
  /** Where a failure is noted. `console.warn`. */
  log?: (line: string) => void
}

export type SendOptions = {
  /**
   * One per report, the same on every try. Made here; pass your own when you
   * may send the same report again later (from a job, say).
   */
  idempotencyKey?: string
  signal?: AbortSignal
}

export type Kaido = {
  /** False without a key, or with an address the key may not be sent to. */
  readonly enabled: boolean
  send(report: KaidoReport, options?: SendOptions): Promise<Result<Filed>>
  /**
   * A stable id for somebody known only by `from` (their address): a hash
   * keyed with the intake key, so `from` cannot be worked out from it.
   */
  visitorId(from: string): string
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"])
const FIRST_WAIT_MS = 500

/** The intake's address, or why the key may not go there. */
const intakeUrl = (raw: string | undefined): URL | string => {
  let url: URL
  try {
    url = new URL(raw?.trim() ?? "")
  } catch {
    return "its address is not a URL"
  }
  if (
    url.protocol !== "https:" &&
    !(url.protocol === "http:" && LOOPBACK.has(url.hostname))
  )
    return "its address is not https"
  if (url.username || url.password || url.search || url.hash)
    return "its address has more than a host and a path"
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/api/v1/reports`
  return url
}

const FAILURES: Record<number, [BaseErrorCode, string]> = {
  400: ["INVALID", "Kaido does not take this report."],
  401: ["UNAUTHORIZED", "Kaido does not know this app's key."],
  403: ["FORBIDDEN", "Kaido does not take reports from this reporter."],
  404: ["NOT_FOUND", "Kaido has no such issue."],
  409: ["CONFLICT", "Kaido is still working on this report."],
  413: ["INVALID", "This report is too long."],
  422: ["INVALID", "Kaido does not take this report."],
  429: ["RATE_LIMITED", "Too many reports. Try again in a while."],
}
const UNREACHED = "Kaido could not be reached. Try again in a while."

/** Retry-After in milliseconds: seconds or a date; undefined for neither. */
const retryAfterMs = (value: string | null): number | undefined => {
  if (!value) return undefined
  if (/^\d+$/.test(value.trim())) return Number(value) * 1000
  const at = Date.parse(value)
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now())
}

const pause = (ms: number, signal: AbortSignal | undefined) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener("abort", done)
    if (signal?.aborted) done()
  })

const filedOf = (body: unknown): Filed => {
  const raw = (body && typeof body === "object" ? body : {}) as Record<
    string,
    unknown
  >
  return {
    id: typeof raw.id === "string" ? raw.id : null,
    issue: Number.isSafeInteger(raw.issue) ? (raw.issue as number) : null,
    outcome: OUTCOMES.find((outcome) => outcome === raw.outcome) ?? null,
    ...(Number.isSafeInteger(raw.logs) ? { logs: raw.logs as number } : {}),
  }
}

type Try =
  | { done: Result<Filed>; note?: string }
  | { again: Result<Filed>; note: string; waitMs?: number }

export function createKaido(options: KaidoOptions): Kaido {
  const {
    timeoutMs = 5000,
    deadlineMs = 15_000,
    tries = 3,
    log = (line: string) => console.warn(line),
  } = options
  const key = options.key?.trim() ?? ""
  const url = key ? intakeUrl(options.url) : "there is no key"
  // A key no header can carry would fail every request.
  const off =
    typeof url === "string"
      ? url
      : /^[\x21-\x7e]+$/.test(key)
        ? null
        : "its key has characters a key cannot have"
  // No key is how an app turns it off; anything else is a mistake.
  if (key && off) log(`[kaido] reporting is off: ${off}`)

  const once = async (
    body: string,
    idempotencyKey: string,
    signal: AbortSignal,
  ): Promise<Try> => {
    let response: Response
    try {
      response = await (options.fetch ?? fetch)(url, {
        method: "POST",
        headers: {
          authorization: `Bearer ${key}`,
          "content-type": "application/json",
          "idempotency-key": idempotencyKey,
        },
        body,
        // Not "error": that looks like a network failure, and would be retried.
        redirect: "manual",
        signal,
      })
    } catch (error) {
      return {
        again: fail("UNAVAILABLE", UNREACHED),
        // The name alone: a message can hold the header it did not like.
        note: `could not be reached (${error instanceof Error ? error.name : "error"})`,
      }
    }
    const { status } = response
    if (status === 200 || status === 201) {
      const filed = filedOf(await response.json().catch(() => null))
      // A 201 is stored, whatever the body. A 200 with no issue is some other page.
      if (status === 201 || filed.issue !== null) return { done: ok(filed) }
      return {
        done: fail("UNAVAILABLE", UNREACHED),
        note: "did not answer as Kaido",
      }
    }
    await response.body?.cancel().catch(() => undefined)
    const note = `answered ${status}`
    if (status === 429 || status >= 500) {
      const [code, message] = FAILURES[status] ?? ["UNAVAILABLE", UNREACHED]
      return {
        again: fail(code, message),
        note,
        waitMs: retryAfterMs(response.headers.get("retry-after")),
      }
    }
    const [code, message] = FAILURES[status] ?? ["UNAVAILABLE", UNREACHED]
    return { done: fail(code, message), note }
  }

  return {
    enabled: off === null,

    async send(report, { idempotencyKey = randomUUID(), signal } = {}) {
      if (off !== null) return fail("UNAVAILABLE", "Reporting is off.")
      const end = Date.now() + deadlineMs
      let body = JSON.stringify(report)
      let withLogs = Boolean(report.logs?.length)
      for (let count = 1; ; count++) {
        const limit = AbortSignal.timeout(
          Math.max(1, Math.min(timeoutMs, end - Date.now())),
        )
        const answer = await once(
          body,
          idempotencyKey,
          signal ? AbortSignal.any([signal, limit]) : limit,
        )
        if ("done" in answer) {
          // An older Kaido refuses the field, or the size (400, 413): the
          // report matters more than its logs. Nothing was filed, so the key
          // stays the same, and this does not count as a try.
          if (withLogs && !answer.done.ok && answer.done.code === "INVALID") {
            log(`[kaido] Kaido ${answer.note} to a report with logs`)
            withLogs = false
            body = JSON.stringify({ ...report, logs: undefined })
            count--
            continue
          }
          if (answer.note) log(`[kaido] Kaido ${answer.note}`)
          return answer.done
        }
        // Spread out, so that apps that failed together do not come back together.
        const wait =
          answer.waitMs ??
          FIRST_WAIT_MS * 2 ** (count - 1) * (0.75 + Math.random() / 2)
        if (count < tries && !signal?.aborted && Date.now() + wait < end) {
          await pause(wait, signal)
          if (!signal?.aborted) continue
        }
        log(`[kaido] Kaido ${answer.note}, tried ${count}×`)
        return answer.again
      }
    },

    visitorId: (from) =>
      createHmac("sha256", key)
        .update(`kaido-visitor:${from}`)
        .digest("hex")
        .slice(0, 32),
  }
}
