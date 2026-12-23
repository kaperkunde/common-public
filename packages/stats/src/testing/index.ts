import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http"
import type { AddressInfo } from "node:net"

import { statsEventProblem } from "../core/event"
import {
  STATS_DROP_REASONS,
  type StatsConfigRequest,
  type StatsConfigView,
  type StatsEvent,
  type StatsEventsResponse,
} from "../core/types"

export type StatsSinkOptions = {
  /** 0 (the default) takes any free port. */
  port?: number
  /** If set, the only app key accepted; otherwise any non-empty bearer is. */
  key?: string
}

export type StatsSink = {
  url: string
  port: number
  /** Every event that arrived, oldest first. */
  events(): StatsEvent[]
  /** The last funnels and pages an app declared. */
  config(): StatsConfigView | null
  /** Waits until at least `count` events arrived (default 1). */
  waitForEvents(count?: number, timeoutMs?: number): Promise<StatsEvent[]>
  reset(): void
  close(): Promise<void>
}

function reply(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" })
  res.end(JSON.stringify(body))
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString("utf8")
}

/**
 * A stand-in for the Token Center's two statistics routes, for an app's own
 * tests: it keeps what arrives and lets the test read it. `GET /stub/stats`
 * answers `{ events, config }` for a test that is not in this process.
 */
export async function startStatsSink(
  options: StatsSinkOptions = {},
): Promise<StatsSink> {
  let events: StatsEvent[] = []
  let config: StatsConfigView | null = null
  const waiters: Array<() => void> = []

  const authorised = (req: IncomingMessage): boolean => {
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1]
    if (!bearer) return false
    return options.key ? bearer === options.key : true
  }

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://sink")
      const method = req.method ?? "GET"
      if (url.pathname === "/stub/stats" && method === "GET")
        return reply(res, 200, { events, config })
      if (url.pathname === "/stub/reset" && method === "POST") {
        events = []
        config = null
        return reply(res, 200, { ok: true })
      }
      if (!authorised(req))
        return reply(res, 401, { error: { code: "unauthorized" } })

      if (url.pathname === "/api/v1/stats/events" && method === "POST") {
        let body: { events?: unknown }
        try {
          body = JSON.parse(await readBody(req))
        } catch {
          return reply(res, 400, { error: { code: "invalid_request" } })
        }
        const batch = Array.isArray(body.events)
          ? (body.events as StatsEvent[])
          : null
        if (!batch || batch.length > 500)
          return reply(res, 400, { error: { code: "invalid_request" } })
        // What the center would drop as invalid is dropped here too, so an
        // app's test sees the event go missing rather than pass.
        const valid = batch.filter((event) => !statsEventProblem(event))
        events.push(...valid)
        for (const wake of waiters.splice(0)) wake()
        const reasons = Object.fromEntries(
          STATS_DROP_REASONS.map((r) => [r, 0]),
        ) as StatsEventsResponse["reasons"]
        reasons.invalid = batch.length - valid.length
        return reply(res, 202, {
          accepted: valid.length,
          dropped: batch.length - valid.length,
          reasons,
        } satisfies StatsEventsResponse)
      }
      if (url.pathname === "/api/v1/stats/config") {
        if (method === "PUT") {
          try {
            const body = JSON.parse(await readBody(req)) as StatsConfigRequest
            // The center refuses the whole declaration for one filter
            // without its value, so an app's test must see that here too.
            const filters = (body.funnels ?? []).flatMap((f) => f.filters ?? [])
            if (filters.some((f) => typeof f.equals !== "string" || !f.equals))
              return reply(res, 400, { error: { code: "invalid_request" } })
            config = {
              funnels: body.funnels ?? [],
              pages: body.pages ?? { home: [], lead: [], ignore: [] },
            }
          } catch {
            return reply(res, 400, { error: { code: "invalid_request" } })
          }
        }
        if (method === "PUT" || method === "GET")
          return reply(
            res,
            200,
            config ?? {
              funnels: [],
              pages: { home: [], lead: [], ignore: [] },
            },
          )
      }
      reply(res, 404, { error: { code: "not_found" } })
    })()
  })

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(options.port ?? 0, "127.0.0.1", resolve)
  })
  const port = (server.address() as AddressInfo).port

  return {
    url: `http://127.0.0.1:${port}`,
    port,
    events: () => [...events],
    config: () => config,
    async waitForEvents(count = 1, timeoutMs = 5000) {
      const deadline = Date.now() + timeoutMs
      while (events.length < count) {
        const left = deadline - Date.now()
        if (left <= 0) break
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, left)
          waiters.push(() => {
            clearTimeout(t)
            resolve()
          })
        })
      }
      return [...events]
    },
    reset() {
      events = []
      config = null
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.()
        server.close(() => resolve())
      }),
  }
}
