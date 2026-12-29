import { createHash, timingSafeEqual } from "node:crypto"

import type { Tool } from "@kaperkunde/mcp"

import type { SessionBackend } from "../backend"
import { OPERATIONS, type Operation } from "../capabilities"
import { startedBy, type StartedSession } from "../errors"
import { callSessionTool, SESSION_META_KEYS } from "../mcp/server"
import { sessionTools } from "../mcp/tools"
import { HTTP_STATUS, openapiDocument } from "../spec/openapi"

/**
 * The HTTP door: the REST API of openapi.yaml over a backend, as a
 * fetch-style handler (`(Request) => Promise<Response>`), so it runs in
 * Node's own server (with an adapter), Hono, Next.js route handlers or
 * Bun alike. Every operation runs the MCP tool of its name through the
 * same validator and error mapping as the MCP door; an operation whose
 * capability the backend lacks answers 501 `unsupported`.
 */

export type HttpOptions = {
  /**
   * The bearer token every request must carry, or a check of one. Never
   * logged or answered. Required: the door serves no one without it.
   */
  token: string | ((token: string) => boolean | Promise<boolean>)
  /** Prompts answered once across doors: share it with the MCP door. */
  answered?: Set<string>
  /** Where the API is mounted ("/api/sessions-v0"), if not at the root. */
  basePath?: string
  /** How often the event stream reads the session, in ms. 2000 by default. */
  pollMs?: number
  /** Called with what the MCP layer reports (faults, mismatches). */
  report?: (event: unknown) => void
}

type Route = { op: Operation; pattern: RegExp; names: string[] }

function routesOf(): Route[] {
  return OPERATIONS.map((op) => {
    const names: string[] = []
    const pattern = new RegExp(
      `^${op.http.path.replace(/\{([a-z_]+)\}/g, (_m, name: string) => {
        names.push(name)
        return "([^/]+)"
      })}$`,
    )
    return { op, pattern, names }
  })
}

const ROUTES = routesOf()
const EVENTS = /^\/sessions\/([^/]+)\/events$/

function json(status: number, body: unknown, headers: HeadersInit = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      ...headers,
    },
  })
}

function error(
  status: number,
  code: string,
  message: string,
  extra: Record<string, unknown> = {},
) {
  return json(
    status,
    { error: { code, message, ...extra } },
    status === 401
      ? { "www-authenticate": 'Bearer realm="agent-sessions"' }
      : {},
  )
}

const digest = (value: string) => createHash("sha256").update(value).digest()

async function authorized(request: Request, token: HttpOptions["token"]) {
  const header = request.headers.get("authorization") ?? ""
  const match = /^Bearer ([\x21-\x7e]{1,4096})$/.exec(header)
  if (!match) return false
  const given = match[1]!
  if (typeof token === "function") return token(given)
  if (token.length === 0) return false
  return timingSafeEqual(digest(given), digest(token))
}

type JsonSchema = {
  type?: string | string[]
  properties?: Record<string, JsonSchema>
  items?: JsonSchema
  anyOf?: JsonSchema[]
}

const typesOf = (schema: JsonSchema | undefined): string[] => {
  if (!schema) return []
  if (schema.anyOf) return schema.anyOf.flatMap(typesOf)
  return [schema.type ?? []].flat()
}

/** A query value as its schema's type says, else as it came. */
function fromQuery(values: string[], schema: JsonSchema | undefined): unknown {
  const types = typesOf(schema)
  if (types.includes("array"))
    return values.map((v) => fromQuery([v], schema?.items))
  const value = values.at(-1)!
  if (types.includes("integer") || types.includes("number")) {
    const n = Number(value)
    return value.trim() !== "" && Number.isFinite(n) ? n : value
  }
  if (types.includes("boolean")) {
    if (value === "true") return true
    if (value === "false") return false
  }
  return value
}

function decode(segment: string): string | undefined {
  try {
    return decodeURIComponent(segment)
  } catch {
    return undefined
  }
}

const MAX_BODY_BYTES = 256 * 1024

async function bodyOf(
  request: Request,
): Promise<Record<string, unknown> | string> {
  const text = await request.text()
  if (text.length > MAX_BODY_BYTES) return "The body is too large."
  if (text.trim() === "") return {}
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? ""))
    return "Send the body as application/json."
  try {
    const body: unknown = JSON.parse(text)
    if (body && typeof body === "object" && !Array.isArray(body))
      return body as Record<string, unknown>
  } catch {
    // answered below
  }
  return "The body is not a JSON object."
}

export function createHttpHandler(
  backend: SessionBackend,
  options: HttpOptions,
): (request: Request) => Promise<Response> {
  const answered = options.answered ?? new Set<string>()
  const base = (options.basePath ?? "").replace(/\/+$/, "")
  const pollMs = Math.max(250, options.pollMs ?? 2000)
  const report = options.report ?? (() => {})
  const tools = sessionTools(backend, { answered })
  const served = new Set(tools.map((t) => t.name))
  let spec: string | undefined

  /** Tools whose start remembers the session a failed start left. */
  function startTools(seen: { started?: StartedSession }): Tool[] {
    const watched = Object.create(backend) as SessionBackend
    watched.start = async (startSpec) => {
      try {
        return await backend.start(startSpec)
      } catch (failure) {
        const started = startedBy(failure)
        if (started) seen.started = started
        throw failure
      }
    }
    return sessionTools(watched, { answered })
  }

  async function run(
    route: Route,
    params: string[],
    request: Request,
  ): Promise<Response> {
    const tool = tools.find((t) => t.name === route.op.tool)!
    const schema = tool.inputSchema() as JsonSchema
    const args: Record<string, unknown> = {}
    const url = new URL(request.url)
    if (route.op.http.method === "get") {
      for (const key of new Set(url.searchParams.keys()))
        args[key] = fromQuery(
          url.searchParams.getAll(key),
          schema.properties?.[key],
        )
    } else {
      const body = await bodyOf(request)
      if (typeof body === "string") return error(400, "invalid_arguments", body)
      Object.assign(args, body)
    }
    for (const [i, name] of route.names.entries()) {
      const value = decode(params[i]!)
      if (value === undefined)
        return error(400, "invalid_arguments", `The ${name} is not readable.`)
      args[name] = value
    }
    const seen: { started?: StartedSession } = {}
    const result = await callSessionTool(
      route.op.tool === "start_session" ? startTools(seen) : tools,
      route.op.tool,
      args,
      { report },
    )
    if (!result.isError) return json(200, result.structuredContent ?? {})
    const code =
      (result._meta?.[SESSION_META_KEYS.error] as { code?: string } | undefined)
        ?.code ?? "internal"
    const message =
      (result.content[0] as { text?: string } | undefined)?.text ?? ""
    return error(
      HTTP_STATUS[code] ?? 500,
      code,
      message,
      seen.started ? { started_session: seen.started.sessionId } : {},
    )
  }

  function events(id: string, request: Request): Response {
    const after = Number(request.headers.get("last-event-id") ?? "")
    let lastSeq = Number.isFinite(after) && after > 0 ? after : 0
    let lastState: string | undefined
    let lastPrompt: string | undefined
    const encoder = new TextEncoder()
    const signal = request.signal
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: string, data: unknown, eventId?: number) =>
          controller.enqueue(
            encoder.encode(
              `${eventId !== undefined ? `id: ${eventId}\n` : ""}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
            ),
          )
        controller.enqueue(encoder.encode(`retry: ${pollMs}\n\n`))
        while (!signal.aborted) {
          const result = await callSessionTool(
            tools,
            "session_status",
            { session_id: id, events: 100, messages: 0 },
            { report },
          )
          if (result.isError) {
            send("error", {
              code:
                (
                  result._meta?.[SESSION_META_KEYS.error] as
                    { code?: string } | undefined
                )?.code ?? "internal",
              message: (result.content[0] as { text?: string }).text,
            })
            break
          }
          const status = result.structuredContent as {
            state: string
            recent: { seq?: number }[]
            pending_permission: unknown
            pending_question: unknown
          }
          const fresh = status.recent
            .filter((item) => item.seq !== undefined && item.seq > lastSeq)
            .reverse()
          for (const item of fresh) {
            send("item", item, item.seq)
            lastSeq = item.seq!
          }
          if (status.state !== lastState) {
            send("state", { state: status.state })
            lastState = status.state
          }
          const prompt = JSON.stringify(
            status.pending_permission ?? status.pending_question ?? null,
          )
          if (prompt !== lastPrompt) {
            if (prompt !== "null")
              send("prompt", {
                pending_permission: status.pending_permission,
                pending_question: status.pending_question,
              })
            lastPrompt = prompt
          }
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, pollMs)
            signal.addEventListener(
              "abort",
              () => {
                clearTimeout(timer)
                resolve()
              },
              { once: true },
            )
          })
        }
        controller.close()
      },
    })
    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-store",
        "x-accel-buffering": "no",
      },
    })
  }

  return async (request) => {
    const url = new URL(request.url)
    if (!url.pathname.startsWith(base))
      return error(404, "not_found", "Nothing is served here.")
    const path = url.pathname.slice(base.length) || "/"
    const method = request.method.toLowerCase()
    if (path === "/openapi.json" && method === "get") {
      spec ??= JSON.stringify(openapiDocument())
      return new Response(spec, {
        headers: { "content-type": "application/json" },
      })
    }
    if (!(await authorized(request, options.token)))
      return error(401, "unauthorized", "Send the bearer token.")
    const stream = EVENTS.exec(path)
    if (stream && method === "get") {
      const id = decode(stream[1]!)
      if (id === undefined)
        return error(
          400,
          "invalid_arguments",
          "The session_id is not readable.",
        )
      return events(id, request)
    }
    let known = false
    for (const route of ROUTES) {
      const match = route.pattern.exec(path)
      if (!match) continue
      known = true
      if (route.op.http.method !== method) continue
      if (!served.has(route.op.tool))
        return error(
          501,
          "unsupported",
          `This provider does not have the ${route.op.capability} capability.`,
        )
      return run(route, match.slice(1), request)
    }
    return known
      ? error(405, "method_not_allowed", "That method is not served here.")
      : error(404, "not_found", "Nothing is served here.")
  }
}
