// Fakes for the module's tests: a scripted model and an in-memory store. Not part of the
// module's surface; only the *.test.ts files import it.
import { HeadMoved } from "./types"
import type {
  AgentConfig,
  AgentMessage,
  AgentThread,
  AgentTool,
  Layer,
  ModelPort,
  ModelReply,
  ModelRequest,
  StorePort,
  ToolCall,
  ToolResult,
} from "./types"

type Row = {
  epoch: number
  seq: number
  role: AgentMessage["role"]
  kind: string
  content: unknown
  meta?: Record<string, unknown>
  foldedInto?: number
}

export type MemoryStore = StorePort & {
  rows: Row[]
  state: {
    epoch: number
    head: number
    tokens: number
    layers: Layer[]
    fed: unknown
    claimed: boolean
  }
  log: string[]
  /** Another writer's rows, slipped in just before the next append, which then loses the race. */
  intrude(messages: Omit<AgentMessage, "seq">[]): void
}

export const memoryStore = (
  init: {
    id?: string
    layers?: Layer[]
    messages?: Omit<AgentMessage, "seq">[]
    tokens?: number
    fed?: unknown
    model?: string
  } = {},
): MemoryStore => {
  const id = init.id ?? "t1"
  let intruders: Omit<AgentMessage, "seq">[] | undefined
  const store: MemoryStore = {
    rows: [],
    log: [],
    state: {
      epoch: 0,
      head: 0,
      tokens: init.tokens ?? 0,
      layers: init.layers ?? [
        { id: "rules", text: "Shared rules." },
        { id: "world", text: "The world." },
      ],
      fed: init.fed ?? null,
      claimed: false,
    },
    intrude(messages) {
      intruders = messages
    },
    async load() {
      const s = store.state
      return {
        id,
        kind: "test",
        model: init.model ?? "model-a",
        epoch: s.epoch,
        head: s.head,
        tokens: s.tokens,
        layers: s.layers,
        fed: s.fed,
        messages: store.rows
          .filter((r) => r.epoch === s.epoch && r.foldedInto === undefined)
          .map(({ epoch: _e, foldedInto: _f, ...m }) => m),
      } satisfies AgentThread
    },
    async append(_id, expect, messages) {
      store.log.push("append")
      if (intruders) {
        const stolen = intruders
        intruders = undefined
        stolen.forEach((m) => push(m))
        throw new HeadMoved()
      }
      if (expect !== store.state.head) throw new HeadMoved()
      messages.forEach((m) => push(m))
      return store.state.head
    },
    async fold(_id, expect, from, to, into) {
      store.log.push("fold")
      if (expect !== store.state.head) throw new HeadMoved()
      const at = store.state.head + 1
      store.rows
        .filter(
          (r) => r.epoch === store.state.epoch && r.seq >= from && r.seq <= to,
        )
        .forEach((r) => {
          r.foldedInto = at
        })
      push(into)
      return store.state.head
    },
    async newEpoch(_id, expect, layers, opening) {
      store.log.push("newEpoch")
      if (expect !== store.state.head) throw new HeadMoved()
      store.state.epoch += 1
      store.state.layers = layers
      opening.forEach((m) => push(m))
      return store.state.head
    },
    async setTokens(_id, tokens) {
      store.state.tokens = tokens
    },
    async setFed(_id, fed) {
      store.state.fed = fed
    },
    async claim() {
      if (store.state.claimed) return false
      store.state.claimed = true
      return true
    },
    async release() {
      store.state.claimed = false
    },
  }
  const push = (m: Omit<AgentMessage, "seq">) => {
    store.state.head += 1
    store.rows.push({
      epoch: store.state.epoch,
      seq: store.state.head,
      role: m.role,
      kind: m.kind,
      content: m.content,
      meta: m.meta,
    })
  }
  init.messages?.forEach(push)
  return store
}

export const usage = (input = 100, output = 10) => ({
  input,
  cacheRead: 0,
  cacheWrite: 0,
  output,
})

let ids = 0
export const callOf = (name: string, args: unknown = {}): ToolCall => ({
  id: `call-${(ids += 1)}`,
  name,
  args,
})

export const reply = (
  toolCalls: ToolCall[],
  text = "",
  u = usage(),
): ModelReply => ({
  content: { text, calls: toolCalls },
  text,
  toolCalls,
  finish: toolCalls.length ? "tool-calls" : "stop",
  usage: u,
})

export type ScriptedModel = ModelPort & {
  requests: ModelRequest[]
  /** What each request looked like when it was made: the store's rows at that moment. */
  seen: number[]
}

/** Answers from a script, in order; a function entry sees the request it answers. */
export const scriptedModel = (
  script: (ModelReply | ((req: ModelRequest) => ModelReply))[],
  onCall?: () => void,
): ScriptedModel => {
  const model: ScriptedModel = {
    requests: [],
    seen: [],
    async complete(req) {
      model.requests.push({ ...req, messages: [...req.messages] })
      onCall?.()
      const next = script[model.requests.length - 1]
      if (!next) throw new Error("The script ran out of replies.")
      return typeof next === "function" ? next(req) : next
    },
    toolResult(call, result) {
      return {
        type: "tool_result",
        id: call.id,
        text: result.content.map((c) => c.text).join("\n"),
        isError: !!result.isError,
      }
    },
  }
  return model
}

/** A request as bytes, tools by their wire shape, so two can be compared. */
export const serialise = (req: ModelRequest): string =>
  JSON.stringify({
    ...req,
    tools: req.tools.map((t) => ({
      name: t.name,
      description: t.description,
      kind: t.kind,
      inputJson: t.inputJson,
    })),
  })

const ok = (text: string): ToolResult => ({
  content: [{ type: "text", text }],
  structuredContent: { ok: true },
})

/** A tool whose own `call` refuses arguments that are not `{ text: string }`, in words. */
export const textTool = (
  name: string,
  kind: AgentTool["kind"],
  extra: Partial<AgentTool> = {},
  onCall: (args: { text: string }) => void = () => {},
): AgentTool => ({
  name,
  description: `The ${name} tool.`,
  kind,
  inputJson: {
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
    additionalProperties: false,
  },
  call: async (args) => {
    const text = (args as { text?: unknown } | null)?.text
    if (typeof text !== "string") {
      return {
        content: [{ type: "text", text: "Refused: text must be a string." }],
        structuredContent: { ok: false, code: "invalid_arguments" },
        isError: true,
      }
    }
    onCall({ text })
    return ok(`${name} ok`)
  },
  ...extra,
})

export const testConfig = (
  over: Partial<AgentConfig<null>> = {},
): AgentConfig<null> => ({
  kind: "test",
  purpose: "test",
  layers: async () => [
    { id: "rules", text: "Shared rules." },
    { id: "world", text: "The world, rebuilt." },
  ],
  opening: async () => [
    { role: "user", kind: "opening", content: "The sheet." },
  ],
  tools: [
    textTool("look", "read"),
    textTool("act", "write"),
    textTool("finish", "write"),
    textTool("write_summary", "write", { answer: true }),
    textTool("answer", "write", { answer: true }),
  ],
  ends: ["finish"],
  maxSteps: 6,
  feed: {
    chunkTokens: 1000,
    summarize: "always",
    summaryAsk: "Summarise this.",
  },
  compaction: { atTokens: 100_000, ask: "Summarise everything." },
  ...over,
})

export const userMsg = (
  kind: string,
  content: unknown,
  meta?: Record<string, unknown>,
): Omit<AgentMessage, "seq"> => ({ role: "user", kind, content, meta })

export const opening = userMsg("opening", "The sheet.")
