// src/agents/types.ts
// The contract the engine and its hosts code against. It is extended only by adding.
// No imports from an app, a database client or an AI SDK belong in src/agents/.

export type AgentMessage = {
  seq: number
  role: "user" | "assistant" | "tool"
  /** Host label: "opening" | "delta" | "summary" | "turn" | "note" | "side-act" | ... */
  kind: string
  /** Provider-neutral content, passed through to the ModelPort untouched. */
  content: unknown
  /** Host data (event ids fed, moments). Never sent to the model. */
  meta?: Record<string, unknown>
}

export type Layer = { id: string; text: string }

export type AgentThread = {
  id: string
  kind: string
  model: string
  epoch: number
  head: number
  /** Input tokens the last call reported for the whole prefix. */
  tokens: number
  /** System layers, frozen for the epoch: byte-stable between calls. */
  layers: Layer[]
  /** The current epoch's messages that are still sent (folded ones left out), by seq. */
  messages: AgentMessage[]
  /** The feed's cursor, opaque to the module. */
  fed: unknown
  parentId?: string
}

export type ToolResult = {
  content: { type: "text"; text: string }[]
  structuredContent: Record<string, unknown>
  isError?: boolean
}

/** A tool as the engine runs it: a JSON Schema, and a `call` that answers in words. */
export type AgentTool = {
  name: string
  description: string
  kind: "read" | "write"
  /** An answer tool: refused outside a fork, and a fork's way of ending. */
  answer?: boolean
  /** JSON Schema 2020-12, strict. */
  inputJson: Record<string, unknown>
  call: (args: unknown, ctx: unknown, extra: unknown) => Promise<ToolResult>
}

export type RunInfo = {
  fork: boolean
  mayAct: boolean
  step: number
  /** In a fork: the answer tool it must end with. */
  endsWith?: string
}

export type Breakpoint =
  | { at: "system"; index: number }
  | { at: "message"; seq: number }
  | { at: "end" }

export type ModelRequest = {
  model: string
  system: Layer[]
  messages: AgentMessage[]
  tools: AgentTool[]
  /** Empty for a one-shot call: no cache marks at all. At most four. */
  breakpoints: Breakpoint[]
  maxOutputTokens?: number
  purpose: string
  /** Opaque to the module: the host's ledger and trace subject. */
  tag?: unknown
}

export type ToolCall = { id: string; name: string; args: unknown }

export type ModelReply = {
  /** The assistant message as it must be stored and replayed (no reasoning). */
  content: unknown
  text: string
  toolCalls: ToolCall[]
  finish: "stop" | "tool-calls" | "length" | "other"
  usage: {
    input: number
    cacheRead: number
    cacheWrite: number
    output: number
  }
}

/** One model call, one step: the module runs the tools itself. */
export type ModelPort = {
  complete(req: ModelRequest): Promise<ModelReply>
  /** How a tool result is stored as a message's content for this provider shape. */
  toolResult(call: ToolCall, result: ToolResult): unknown
}

export type StorePort = {
  load(threadId: string): Promise<AgentThread>
  /** Conditioned on head; throws HeadMoved when another writer got there first. */
  append(
    threadId: string,
    expectHead: number,
    messages: Omit<AgentMessage, "seq">[],
  ): Promise<number>
  /** Marks seq fromSeq..toSeq as folded into the message `into` (which it appends). Rows stay. */
  fold(
    threadId: string,
    expectHead: number,
    fromSeq: number,
    toSeq: number,
    into: Omit<AgentMessage, "seq">,
  ): Promise<number>
  /** Compaction only: a new epoch with fresh layers and opening. Old rows stay. */
  newEpoch(
    threadId: string,
    expectHead: number,
    layers: Layer[],
    opening: Omit<AgentMessage, "seq">[],
  ): Promise<number>
  setTokens(threadId: string, tokens: number): Promise<void>
  setFed(threadId: string, fed: unknown): Promise<void>
  /** One run per thread: a lease. */
  claim(threadId: string, seconds: number): Promise<boolean>
  release(threadId: string): Promise<void>
  // There is deliberately no cut, rewind, delete or reset. Threads are never rebuilt.
}

export type Clock = { now(): number }

/** What the host appends from its own data. One call returns at most one chunk. */
export type FeedPort = {
  next(
    thread: AgentThread,
    maxTokens: number,
  ): Promise<{
    message: Omit<AgentMessage, "seq"> | null
    fed: unknown
    more: boolean
  }>
}

export type AgentConfig<Ctx> = {
  kind: string
  purpose: string
  /** Built at thread creation and at each compaction, then frozen. Most shared first. */
  layers: (ctx: Ctx) => Promise<Layer[]>
  /** The subject's opening messages (what it starts from); empty for none. */
  opening: (ctx: Ctx) => Promise<Omit<AgentMessage, "seq">[]>
  /** Fixed for the kind, sorted by name. Never narrowed per call. */
  tools: AgentTool[]
  /** Words mean refused; undefined means go on to the tool. */
  permit?: (
    tool: AgentTool,
    args: unknown,
    run: RunInfo,
    ctx: Ctx,
  ) => string | undefined | Promise<string | undefined>
  /** Tool names whose successful call ends a turn. */
  ends: string[]
  /**
   * Added: whether a successful call to one of `ends` really ends the turn. Absent, every one
   * does. A tool whose answer says "not yet" (a checkpoint before resting) says so here.
   */
  endsWhen?: (call: ToolCall, result: ToolResult) => boolean
  maxSteps: number
  feed: {
    chunkTokens: number
    /** "always": every chunk is folded by fork-and-summarize. "backlog": only while more than one chunk waits. */
    summarize: "always" | "backlog"
    summaryAsk: string
  }
  compaction: { atTokens: number; ask: string }
}

export type AgentResult = {
  ended: "tool" | "steps" | "silent" | "stopped"
  endedBy?: ToolCall
  steps: number
  calls: ToolCall[]
  text: string
  /** Added by the agent module: the thread's claim was held by another run, so nothing ran. */
  busy?: true
}

export class HeadMoved extends Error {}

// ---- Additions by the agent module (nothing above is renamed or removed) ----

/** What the host hands every entry point. */
export type AgentPorts = { model: ModelPort; store: StorePort; clock?: Clock }

/** What a caller may say about one run, feed or fork. */
export type RunOptions = {
  /** Awaited between steps (and between feed chunks); "stop" ends the run where it stands. */
  between?: () => Promise<"stop" | void> | "stop" | void
  maxOutputTokens?: number
  /** Opaque: the host's ledger and trace subject, passed through on every request. */
  tag?: unknown
  /** Ledger label for these calls; the config's purpose when absent. */
  purpose?: string
  /** Lease length when this call takes the thread's claim. */
  claimSeconds?: number
  /** The caller already holds the thread's claim: do not take or release it. */
  holdsClaim?: boolean
}
