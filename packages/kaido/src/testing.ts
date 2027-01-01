import { createServer } from "node:http"
import type { AddressInfo } from "node:net"

import {
  MAX_BODY_BYTES,
  MAX_BODY_BYTES_WITH_LOGS,
  MAX_LOG_NAME,
  MAX_LOGS,
  MAX_LOGS_BYTES,
  MAX_METADATA_KEY,
  MAX_METADATA_KEYS,
  MAX_METADATA_VALUE,
  MAX_REPORTER,
  MAX_TEXT,
} from "./limits"
import { emailOf, type KaidoReport } from "./report"

/**
 * A stand-in for Kaido in an app's tests: in memory, and as strict as the
 * real one about the key, the fields and anonymous reports. For unit tests
 * pass its `fetch` to `createKaido`; for end-to-end tests let it `listen`.
 */

export type FakeKaidoOptions = {
  /** The key it takes. */
  key?: string
  /** Take reports without an email. Off by default, as in a new Kaido app. */
  anonymous?: boolean
}

/** One answer to give in place of the real one; "network" fails the fetch. */
export type FakeAnswer =
  "network" | { status: number; headers?: Record<string, string> }

export type FakeKaido = {
  url: string
  key: string
  /** What it has taken, oldest first. A repeated Idempotency-Key counts once. */
  reports: KaidoReport[]
  /** Every request that reached it, also those it refused. */
  requests: { idempotencyKey: string | null; status: number }[]
  /** Give these answers first, one per request. */
  answerNext(...answers: FakeAnswer[]): void
  /** Forget everything. */
  reset(): void
  fetch: typeof fetch
  /**
   * Serve it on this machine, for an app in another process. `GET /taken`
   * answers what it has taken. The port is free to choose: 0, the default.
   */
  listen(port?: number): Promise<{ url: string; close: () => Promise<void> }>
}

const FIELDS = new Set([
  "reporter",
  "text",
  "email",
  "emailTrusted",
  "issueId",
  "metadata",
  "logs",
])

const goodLogs = (logs: unknown): boolean =>
  Array.isArray(logs) &&
  logs.length <= MAX_LOGS &&
  logs.every(
    (log) =>
      typeof log?.name === "string" &&
      log.name.length > 0 &&
      log.name.length <= MAX_LOG_NAME &&
      typeof log.text === "string",
  ) &&
  logs.reduce((sum, log) => sum + Buffer.byteLength(log.text), 0) <=
    MAX_LOGS_BYTES

/** The first field Kaido would refuse, or null. */
const badField = (body: unknown): string | null => {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "body"
  const raw = body as Record<string, unknown>
  const unknown = Object.keys(raw).find((name) => !FIELDS.has(name))
  if (unknown) return unknown
  const text = (value: unknown, max: number) =>
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.trim().length <= max
  if (!text(raw.reporter, MAX_REPORTER)) return "reporter"
  if (!text(raw.text, MAX_TEXT)) return "text"
  if (raw.email !== undefined && emailOf(raw.email) !== raw.email)
    return "email"
  if (raw.emailTrusted !== undefined && typeof raw.emailTrusted !== "boolean")
    return "emailTrusted"
  if (
    raw.issueId !== undefined &&
    !(Number.isSafeInteger(raw.issueId) && (raw.issueId as number) > 0)
  )
    return "issueId"
  if (raw.logs !== undefined && !goodLogs(raw.logs)) return "logs"
  if (raw.metadata === undefined) return null
  if (
    !raw.metadata ||
    typeof raw.metadata !== "object" ||
    Array.isArray(raw.metadata)
  )
    return "metadata"
  const entries = Object.entries(raw.metadata)
  const fits = ([name, value]: [string, unknown]) =>
    name.length <= MAX_METADATA_KEY &&
    (value === null ||
      typeof value === "number" ||
      typeof value === "boolean" ||
      (typeof value === "string" && value.length <= MAX_METADATA_VALUE))
  return entries.length <= MAX_METADATA_KEYS && entries.every(fits)
    ? null
    : "metadata"
}

const problem = (status: number, code: string, field?: string) =>
  new Response(
    JSON.stringify({
      type: "about:blank",
      title: code,
      status,
      detail: field ? `Not valid: ${field}.` : code,
      code,
      ...(field ? { field } : {}),
    }),
    { status, headers: { "content-type": "application/problem+json" } },
  )

export function createFakeKaido({
  key = "kd_test_key",
  anonymous = false,
}: FakeKaidoOptions = {}): FakeKaido {
  const reports: KaidoReport[] = []
  const requests: FakeKaido["requests"] = []
  const answers: FakeAnswer[] = []
  const seen = new Map<string, object>()

  const take = async (
    request: Request,
    idempotencyKey: string | null,
  ): Promise<Response> => {
    if (
      request.method !== "POST" ||
      !new URL(request.url).pathname.endsWith("/api/v1/reports")
    )
      return problem(404, "NOT_FOUND")
    if (request.headers.get("authorization") !== `Bearer ${key}`)
      return problem(401, "UNAUTHORIZED")
    const raw = await request.text()
    const size = Buffer.byteLength(raw)
    if (size > MAX_BODY_BYTES_WITH_LOGS) return problem(413, "INVALID")
    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      return problem(400, "INVALID")
    }
    const hasLogs = Boolean((body as Partial<KaidoReport> | null)?.logs)
    if (size > MAX_BODY_BYTES && !hasLogs) return problem(413, "INVALID")
    const field = badField(body)
    if (field) return problem(400, "INVALID", field)
    const report = body as KaidoReport
    if (!report.email && !anonymous) return problem(403, "FORBIDDEN")
    const before = idempotencyKey ? seen.get(idempotencyKey) : undefined
    if (before) return Response.json(before, { status: 201 })
    reports.push(report)
    const answer = {
      id: `report-${reports.length}`,
      issue: report.issueId ?? reports.length,
      outcome: report.issueId ? "reply" : "new",
      ...(report.logs ? { logs: report.logs.length } : {}),
    }
    if (idempotencyKey) seen.set(idempotencyKey, answer)
    return Response.json(answer, { status: 201 })
  }

  const handle = async (request: Request): Promise<Response | null> => {
    const idempotencyKey = request.headers.get("idempotency-key")
    const next = answers.shift()
    if (next === "network") {
      requests.push({ idempotencyKey, status: 0 })
      return null
    }
    const response = next
      ? new Response(null, { status: next.status, headers: next.headers })
      : await take(request, idempotencyKey)
    requests.push({ idempotencyKey, status: response.status })
    return response
  }

  return {
    url: "https://kaido.test",
    key,
    reports,
    requests,
    answerNext: (...next) => void answers.push(...next),
    reset: () => {
      reports.length = 0
      requests.length = 0
      answers.length = 0
      seen.clear()
    },
    fetch: async (input, init) => {
      const response = await handle(new Request(input, init))
      if (!response) throw new TypeError("fetch failed")
      return response
    },
    listen: async (port = 0) => {
      const server = createServer(async (req, res) => {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(chunk as Buffer)
        if (req.method === "GET" && req.url === "/taken") {
          res.writeHead(200, { "content-type": "application/json" })
          res.end(JSON.stringify(reports))
          return
        }
        const headers = new Headers()
        for (const name of ["authorization", "idempotency-key"]) {
          const value = req.headers[name]
          if (typeof value === "string") headers.set(name, value)
        }
        const response = await handle(
          new Request(`http://127.0.0.1${req.url ?? "/"}`, {
            method: req.method,
            headers,
            ...(chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}),
          }),
        )
        if (!response) {
          req.socket.destroy()
          return
        }
        res.writeHead(response.status, Object.fromEntries(response.headers))
        res.end(await response.text())
      })
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject)
        server.listen(port, "127.0.0.1", resolve)
      })
      return {
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        close: () =>
          new Promise<void>((resolve) => {
            server.close(() => resolve())
            server.closeAllConnections()
          }),
      }
    },
  }
}
