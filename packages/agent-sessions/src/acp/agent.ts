import type { Tool } from "@kaperkunde/mcp"
import type { CallToolResult } from "@modelcontextprotocol/server"

import type { SessionBackend } from "../backend"
import {
  ACP_PROTOCOL_VERSION,
  capabilitiesOf,
  ERROR_KEY,
  META_KEY,
  OPERATIONS,
  providerInfo,
} from "../capabilities"
import { callSessionTool, SESSION_META_KEYS } from "../mcp/server"
import { sessionTools } from "../mcp/tools"
import type { Item } from "../types"

/**
 * The ACP door: a backend as an ACP agent (JSON-RPC 2.0, ACP v1), with the
 * Agent Sessions extension (docs/agent-sessions.md). ACP's own methods map
 * onto the core (session/new starts, session/prompt sends and follows the
 * turn, session/cancel interrupts, session/list lists, session/set_title
 * renames); every `_gg.pcp/…` method runs the MCP tool of its operation
 * with the tool's arguments and answers its structured answer. Every call
 * goes through the same validator and error mapping as the MCP door.
 *
 * It is transport-free: hand `receive` each message from the client and
 * give `send` a way to write one; `serveAcpStdio` does that over
 * newline-delimited JSON.
 */

type Json = Record<string, unknown>
type Id = string | number

export type AcpMessage = {
  jsonrpc: "2.0"
  id?: Id | null
  method?: string
  params?: unknown
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}

export type AcpOptions = {
  /** Writes one message to the client. */
  send: (message: AcpMessage) => void
  /** Prompts answered once across doors: share it with the MCP door. */
  answered?: Set<string>
  /** How often a prompt turn reads the session, in ms. 2000 by default. */
  pollMs?: number
  /** The longest a prompt turn is followed, in ms. 30 minutes by default. */
  turnTimeoutMs?: number
  /** Called with what the MCP layer reports (faults, mismatches). */
  report?: (event: unknown) => void
}

/** JSON-RPC and ACP error codes. */
export const ACP_ERRORS = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  authRequired: -32000,
  resourceNotFound: -32002,
} as const

const CODE_OF: Record<string, number> = {
  invalid_arguments: ACP_ERRORS.invalidParams,
  refused: ACP_ERRORS.invalidParams,
  unsupported: ACP_ERRORS.invalidParams,
  not_found: ACP_ERRORS.resourceNotFound,
  signed_out: ACP_ERRORS.authRequired,
  backend: ACP_ERRORS.internal,
  internal: ACP_ERRORS.internal,
}

class RpcError extends Error {
  readonly code: number
  readonly data: unknown
  constructor(code: number, message: string, data?: unknown) {
    super(message)
    this.code = code
    this.data = data
  }
}

const isRecord = (value: unknown): value is Json =>
  value !== null && typeof value === "object" && !Array.isArray(value)

const extension = (params: Json): Json => {
  const meta = params._meta
  const ours = isRecord(meta) ? meta[META_KEY] : undefined
  return isRecord(ours) ? ours : {}
}

const unsupported = (message: string) =>
  new RpcError(ACP_ERRORS.methodNotFound, message, {
    [ERROR_KEY]: "unsupported",
  })

/** States a prompt turn ends on, and the stop reason each gives. */
const TURN_ENDS: Record<string, string> = {
  waiting: "end_turn",
  needs_answer: "end_turn",
  stalled: "end_turn",
  done: "end_turn",
}

export type AcpAgent = {
  /** Handles one message from the client. Never throws. */
  receive(message: unknown): Promise<void>
}

export function createAcpAgent(
  backend: SessionBackend,
  options: AcpOptions,
): AcpAgent {
  const answered = options.answered ?? new Set<string>()
  const pollMs = Math.max(100, options.pollMs ?? 2000)
  const turnTimeoutMs = options.turnTimeoutMs ?? 30 * 60_000
  const report = options.report ?? (() => {})
  const tools = sessionTools(backend, { answered })
  const caps = new Set(capabilitiesOf(backend))
  const extensionTools = new Map(
    OPERATIONS.filter((o) => o.acp.startsWith("_")).map((o) => [o.acp, o]),
  )
  /** Turns being followed, by session: set when the client cancels. */
  const turns = new Map<string, { cancelled: boolean; wake: () => void }>()
  /** Requests to the client waiting for an answer. */
  const asked = new Map<Id, (message: AcpMessage) => void>()
  let nextId = 0

  async function tool(name: string, args: Json): Promise<Json> {
    if (!tools.some((t: Tool) => t.name === name))
      throw unsupported("This provider does not serve that.")
    const result: CallToolResult = await callSessionTool(tools, name, args, {
      report,
    })
    if (!result.isError) return (result.structuredContent ?? {}) as Json
    const code =
      (result._meta?.[SESSION_META_KEYS.error] as { code?: string } | undefined)
        ?.code ?? "internal"
    const message =
      (result.content[0] as { text?: string } | undefined)?.text ?? ""
    throw new RpcError(CODE_OF[code] ?? ACP_ERRORS.internal, message, {
      [ERROR_KEY]: code,
    })
  }

  function ask(method: string, params: Json): Promise<AcpMessage> {
    const id = `agent-${++nextId}`
    return new Promise((resolve) => {
      asked.set(id, resolve)
      options.send({ jsonrpc: "2.0", id, method, params })
    })
  }

  function update(sessionId: string, value: Json) {
    options.send({
      jsonrpc: "2.0",
      method: "session/update",
      params: { sessionId, update: value },
    })
  }

  /** What one item of a session's work is to the client, if anything. */
  function updateOf(item: Item): Json | undefined {
    const id = item.seq !== undefined ? `item-${item.seq}` : undefined
    switch (item.kind) {
      case "assistant":
        if (item.text)
          return {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: item.text },
            ...(id ? { messageId: id } : {}),
          }
        if (item.tools?.length && id)
          return {
            sessionUpdate: "tool_call",
            toolCallId: id,
            title: item.tools.join(", "),
            kind: "other",
            status: "completed",
          }
        return undefined
      default:
        return undefined
    }
  }

  async function initialize(): Promise<Json> {
    const info = providerInfo(backend)
    return {
      protocolVersion: ACP_PROTOCOL_VERSION,
      agentCapabilities: {
        loadSession: false,
        promptCapabilities: {},
        mcpCapabilities: {},
        sessionCapabilities: {
          list: {},
          ...(caps.has("rename") ? { title: {} } : {}),
        },
        _meta: { [META_KEY]: info },
      },
      agentInfo: {
        name: backend.provider.kind,
        title: backend.provider.name,
        version: backend.provider.version,
      },
      authMethods: [],
    }
  }

  async function newSession(params: Json): Promise<Json> {
    const start = extension(params)
    const noRepo = caps.has("optional_repo") && start.repo === undefined
    if (
      (typeof start.repo !== "string" && !noRepo) ||
      typeof start.task !== "string"
    )
      throw new RpcError(
        ACP_ERRORS.invalidParams,
        caps.has("optional_repo")
          ? `These sessions start with a task: put task, and repo if it works in one, in _meta["${META_KEY}"].`
          : `These sessions start on a repository with a task: put repo and task in _meta["${META_KEY}"].`,
        { [ERROR_KEY]: "invalid_arguments" },
      )
    const started = await tool("start_session", start)
    return {
      sessionId: started.session_id,
      _meta: { [META_KEY]: started },
    }
  }

  async function listSessions(params: Json): Promise<Json> {
    if (params.cursor !== undefined && params.cursor !== null)
      throw new RpcError(
        ACP_ERRORS.invalidParams,
        "That cursor is not one of mine.",
        {
          [ERROR_KEY]: "invalid_arguments",
        },
      )
    const listed = await tool("list_sessions", extension(params))
    const sessions = (listed.sessions as Json[]).map((s) => ({
      sessionId: s.id,
      cwd: "/",
      title: s.title,
      updatedAt: s.updated_at ?? undefined,
      _meta: {
        [META_KEY]: {
          status: s.status,
          repo: s.repo,
          repos: s.repos,
          launch_id: s.launch_id,
        },
      },
    }))
    return {
      sessions: JSON.parse(JSON.stringify(sessions)) as Json[],
      ...(listed.note ? { _meta: { [META_KEY]: { note: listed.note } } } : {}),
    }
  }

  async function setTitle(params: Json): Promise<Json> {
    if (!caps.has("rename")) throw unsupported("This provider cannot rename.")
    await tool("rename_session", {
      session_id: params.sessionId,
      title: params.title,
    })
    return {}
  }

  /** Asks the client about a permission prompt, and answers it as told. */
  async function permission(
    sessionId: string,
    pending: Json,
  ): Promise<"answered" | "cancelled" | "unanswerable"> {
    const shown = pending.input
    const options = [
      ...(typeof shown === "string"
        ? [{ optionId: "allow_once", name: "Allow once", kind: "allow_once" }]
        : []),
      { optionId: "reject_once", name: "Deny", kind: "reject_once" },
    ]
    const answer = await ask("session/request_permission", {
      sessionId,
      toolCall: {
        toolCallId: `permission-${String(pending.request_id)}`,
        title: String(pending.tool),
        kind: "other",
        status: "pending",
        ...(typeof shown === "string" ? { rawInput: { input: shown } } : {}),
      },
      options,
      _meta: { [META_KEY]: { pending_permission: pending } },
    })
    const outcome = isRecord(answer.result) ? answer.result.outcome : undefined
    if (!isRecord(outcome) || outcome.outcome !== "selected") return "cancelled"
    const allow = outcome.optionId === "allow_once" && typeof shown === "string"
    await tool("answer_permission", {
      session_id: sessionId,
      request_id: pending.request_id,
      decision: allow ? "allow" : "deny",
      ...(allow ? { expected_input: shown } : {}),
    })
    return "answered"
  }

  async function prompt(params: Json): Promise<Json> {
    const sessionId = params.sessionId
    if (typeof sessionId !== "string")
      throw new RpcError(ACP_ERRORS.invalidParams, "Name the sessionId.")
    const blocks = Array.isArray(params.prompt) ? params.prompt : []
    const text = blocks
      .filter((b): b is Json => isRecord(b) && b.type === "text")
      .map((b) => String(b.text))
      .join("\n\n")
    if (text === "")
      throw new RpcError(
        ACP_ERRORS.invalidParams,
        "Only text prompts are taken.",
        { [ERROR_KEY]: "unsupported" },
      )
    const extra = extension(params)
    const before = await tool("session_status", {
      session_id: sessionId,
      events: 1,
      messages: 0,
    })
    let lastSeq = ((before.recent as Item[])[0]?.seq as number | undefined) ?? 0
    const isCommand = caps.has("commands") && /^\/[a-z]/i.test(text)
    if (isCommand)
      await tool("run_command", { session_id: sessionId, command: text })
    else
      await tool("send_message", {
        session_id: sessionId,
        message: text,
        ...extra,
      })

    const turn = { cancelled: false, wake: () => {} }
    turns.get(sessionId)?.wake()
    turns.set(sessionId, turn)
    const deadline = Date.now() + turnTimeoutMs
    let state = "working"
    let seenWork = false
    try {
      while (!turn.cancelled && Date.now() < deadline) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, pollMs)
          turn.wake = () => {
            clearTimeout(timer)
            resolve()
          }
        })
        if (turn.cancelled) break
        const status = await tool("session_status", {
          session_id: sessionId,
          events: 100,
          messages: 0,
        })
        state = String(status.state)
        const fresh = (status.recent as Item[])
          .filter((i) => i.seq !== undefined && i.seq > lastSeq)
          .reverse()
        for (const item of fresh) {
          lastSeq = item.seq!
          if (item.kind !== "user") seenWork = true
          const value = updateOf(item)
          if (value) update(sessionId, value)
        }
        if (isRecord(status.context)) {
          const context = status.context as Json
          if (
            typeof context.used_tokens === "number" &&
            typeof context.limit_tokens === "number"
          )
            update(sessionId, {
              sessionUpdate: "usage_update",
              used: context.used_tokens,
              size: context.limit_tokens,
            })
        }
        if (state === "needs_permission") {
          const pending = status.pending_permission
          if (caps.has("prompts") && isRecord(pending)) {
            const done = await permission(sessionId, pending)
            if (done === "cancelled") {
              turn.cancelled = true
              break
            }
            continue
          }
          break
        }
        // A session that has not taken the message up yet still reads as
        // waiting: the turn ends only once it did some work.
        if (state in TURN_ENDS && (seenWork || state !== "waiting")) break
      }
    } finally {
      if (turns.get(sessionId) === turn) turns.delete(sessionId)
    }
    const stopReason = turn.cancelled
      ? "cancelled"
      : Date.now() >= deadline
        ? "max_turn_requests"
        : (TURN_ENDS[state] ?? "end_turn")
    return { stopReason, _meta: { [META_KEY]: { state } } }
  }

  async function cancel(params: Json) {
    const sessionId = params.sessionId
    if (typeof sessionId !== "string") return
    const turn = turns.get(sessionId)
    if (turn) {
      turn.cancelled = true
      turn.wake()
    }
    await tool("interrupt_session", { session_id: sessionId }).catch(() => {})
  }

  async function dispatch(method: string, params: Json): Promise<unknown> {
    switch (method) {
      case "initialize":
        return initialize()
      case "authenticate":
        return {}
      case "session/new":
        return newSession(params)
      case "session/list":
        return listSessions(params)
      case "session/prompt":
        return prompt(params)
      case "session/set_title":
        return setTitle(params)
    }
    const op = extensionTools.get(method)
    if (!op)
      throw new RpcError(
        ACP_ERRORS.methodNotFound,
        `Method not found: ${method}`,
      )
    if (op.capability && !caps.has(op.capability))
      throw unsupported(
        `This provider does not have the ${op.capability} capability.`,
      )
    const { _meta: _ignored, ...args } = params
    return tool(op.tool, args)
  }

  return {
    async receive(raw) {
      if (!isRecord(raw) || raw.jsonrpc !== "2.0") {
        options.send({
          jsonrpc: "2.0",
          id: null,
          error: {
            code: ACP_ERRORS.invalidRequest,
            message: "Not JSON-RPC 2.0.",
          },
        })
        return
      }
      const message = raw as AcpMessage
      // An answer to a request of ours.
      if (message.method === undefined) {
        if (message.id !== undefined && message.id !== null) {
          const resolve = asked.get(message.id)
          asked.delete(message.id)
          resolve?.(message)
        }
        return
      }
      const params = isRecord(message.params) ? message.params : {}
      const isRequest = message.id !== undefined && message.id !== null
      if (!isRequest) {
        if (message.method === "session/cancel") await cancel(params)
        return // unknown notifications are ignored, as ACP says
      }
      try {
        const result = await dispatch(message.method, params)
        options.send({ jsonrpc: "2.0", id: message.id!, result })
      } catch (failure) {
        const error =
          failure instanceof RpcError
            ? failure
            : new RpcError(
                ACP_ERRORS.internal,
                "Something went wrong reaching the sessions.",
                {
                  [ERROR_KEY]: "internal",
                },
              )
        if (!(failure instanceof RpcError))
          report({ kind: "acp_fault", failure })
        options.send({
          jsonrpc: "2.0",
          id: message.id!,
          error: {
            code: error.code,
            message: error.message,
            ...(error.data !== undefined ? { data: error.data } : {}),
          },
        })
      }
    },
  }
}

/**
 * Serves an agent over newline-delimited JSON, ACP's stdio transport:
 * `serveAcpStdio(backend, { input: process.stdin, output: process.stdout })`.
 * Requests are handled concurrently (a prompt turn does not hold the rest).
 * Resolves when the input ends.
 */
export async function serveAcpStdio(
  backend: SessionBackend,
  options: Omit<AcpOptions, "send"> & {
    input: AsyncIterable<Uint8Array | string>
    output: { write(chunk: string): unknown }
  },
): Promise<void> {
  const { input, output, ...rest } = options
  const agent = createAcpAgent(backend, {
    ...rest,
    send: (message) => output.write(`${JSON.stringify(message)}\n`),
  })
  const decoder = new TextDecoder()
  const running = new Set<Promise<void>>()
  let buffer = ""
  const take = (line: string) => {
    if (line.trim() === "") return
    let message: unknown
    try {
      message = JSON.parse(line)
    } catch {
      output.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: ACP_ERRORS.parse, message: "Not JSON." } })}\n`,
      )
      return
    }
    const run = agent.receive(message).finally(() => running.delete(run))
    running.add(run)
  }
  for await (const chunk of input) {
    buffer +=
      typeof chunk === "string"
        ? chunk
        : decoder.decode(chunk, { stream: true })
    let at: number
    while ((at = buffer.indexOf("\n")) >= 0) {
      take(buffer.slice(0, at))
      buffer = buffer.slice(at + 1)
    }
  }
  take(buffer)
  await Promise.all(running)
}
