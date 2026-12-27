import type {
  AgentConfig,
  AgentMessage,
  AgentThread,
  AgentTool,
  Breakpoint,
  Layer,
  ModelRequest,
} from "./types"

/** Anthropic's own ceiling on cache marks in one request. */
export const MAX_BREAKPOINTS = 4

/** The configuration's fixed tool list, sorted by name so its bytes never move. */
export const sortedTools = (tools: AgentTool[]): AgentTool[] =>
  [...tools].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))

export const bySeq = (messages: AgentMessage[]): AgentMessage[] =>
  [...messages].sort((a, b) => a.seq - b.seq)

/**
 * The marks for a long-lived thread: after the first system layer, after the last one, after
 * the opening (when there is one that is not already the last message), and at the end.
 */
export const threadBreakpoints = (
  layers: Layer[],
  messages: AgentMessage[],
): Breakpoint[] => {
  const marks: Breakpoint[] = []
  if (layers.length > 0) marks.push({ at: "system", index: 0 })
  if (layers.length > 1) marks.push({ at: "system", index: layers.length - 1 })
  const ordered = bySeq(messages)
  const last = ordered[ordered.length - 1]
  const opening = [...ordered].reverse().find((m) => m.kind === "opening")
  if (opening && opening.seq !== last?.seq) {
    marks.push({ at: "message", seq: opening.seq })
  }
  marks.push({ at: "end" })
  return marks.slice(-MAX_BREAKPOINTS)
}

export type LayoutOptions = {
  /** "thread": the long-lived layout; "none": a one-shot; or an explicit plan (a fork's). */
  breakpoints: "thread" | "none" | Breakpoint[]
  purpose?: string
  maxOutputTokens?: number
  tag?: unknown
}

/**
 * Thread and configuration to one request. Order is tools (sorted), system layers, messages;
 * the volatile text is whatever the caller appended last, so it stays the last message.
 */
export const buildRequest = <Ctx>(
  thread: Pick<AgentThread, "model" | "layers" | "messages">,
  config: Pick<AgentConfig<Ctx>, "tools" | "purpose">,
  options: LayoutOptions,
): ModelRequest => {
  const messages = bySeq(thread.messages)
  const breakpoints =
    options.breakpoints === "thread"
      ? threadBreakpoints(thread.layers, messages)
      : options.breakpoints === "none"
        ? []
        : options.breakpoints.slice(-MAX_BREAKPOINTS)
  return {
    model: thread.model,
    system: thread.layers,
    messages,
    tools: sortedTools(config.tools),
    breakpoints,
    maxOutputTokens: options.maxOutputTokens,
    purpose: options.purpose ?? config.purpose,
    tag: options.tag,
  }
}
