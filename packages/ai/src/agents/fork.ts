import { bySeq, buildRequest } from "./layout"
import { runLoop } from "./loop"
import { appendTo } from "./session"
import { resultText } from "./tools"
import type {
  AgentConfig,
  AgentMessage,
  AgentPorts,
  AgentResult,
  Breakpoint,
  ModelReply,
} from "./types"

export type ForkOptions = {
  /** The fork's own ask, after the tail. */
  append: Omit<AgentMessage, "seq">[]
  /** The answer tool the fork must end with. */
  endsWith: string
  /** May the fork's write tools run (through the same permit and database gates)? */
  mayAct?: boolean
  /** Append each successful write the fork makes to the parent, as one `side-act` message. */
  record?: boolean
  /** A stored chat tail, sent after the parent's messages. */
  tail?: AgentMessage[]
  maxSteps: number
  maxOutputTokens?: number
  purpose?: string
  tag?: unknown
  /**
   * Told each message the fork's own loop adds (its replies, tool results and nudges) as it is
   * added, for a host keeping a chat's tail: each step is stored as it finishes. Not told the
   * tail or the ask, which the host already has.
   */
  persist?: (messages: Omit<AgentMessage, "seq">[]) => Promise<void>
  between?: () => Promise<"stop" | void> | "stop" | void
}

export type ForkResult = {
  /** The arguments of the `endsWith` call, when the fork made it. */
  args?: unknown
  result: AgentResult
  /** The last call's usage: its input is the size of the whole prefix, the ask included. */
  usage?: ModelReply["usage"]
}

/**
 * A call on a parent thread's exact prefix -- tools, layers, model and every message unchanged --
 * with the tail and the fork's own ask after it. Nothing is written to the parent unless
 * `record` is set. The caller holds the parent's claim where one is needed.
 */
export const forkAgent = async <Ctx>(
  config: AgentConfig<Ctx>,
  ctx: Ctx,
  threadId: string,
  options: ForkOptions,
  ports: AgentPorts,
): Promise<ForkResult> => {
  const { store, model } = ports
  const parent = await store.load(threadId)
  const prefix = bySeq(parent.messages)
  const mayAct = options.mayAct ?? false
  const loops = options.maxSteps > 1

  let next = Math.max(parent.head, ...prefix.map((m) => m.seq)) + 1
  const local: AgentMessage[] = []
  const add = async (messages: Omit<AgentMessage, "seq">[]) => {
    for (const m of messages) {
      local.push({ ...m, seq: next })
      next += 1
    }
  }
  await add([
    ...(options.tail ?? []).map(({ seq: _seq, ...rest }) => rest),
    ...options.append,
  ])

  // One mark at the parent's head, so the parent's next turn reads through it; the fork's own
  // tail is marked only when it may loop.
  const marks: Breakpoint[] = []
  const lastParent = prefix[prefix.length - 1]
  if (lastParent) marks.push({ at: "message", seq: lastParent.seq })
  if (loops) marks.push({ at: "end" })

  const looped = await runLoop({
    config,
    ctx,
    model,
    ends: [options.endsWith],
    fork: true,
    mayAct,
    endsWith: options.endsWith,
    maxSteps: options.maxSteps,
    between: options.between,
    transcript: {
      request: () =>
        buildRequest({ ...parent, messages: [...prefix, ...local] }, config, {
          breakpoints: marks,
          purpose: options.purpose,
          maxOutputTokens: options.maxOutputTokens,
          tag: options.tag,
        }),
      add: async (messages) => {
        await add(messages)
        await options.persist?.(messages)
      },
      afterTool: async (tool, call, result) => {
        if (!options.record || !tool || tool.kind !== "write") return
        if (tool.answer || result.isError) return
        await appendTo(store, parent, [
          {
            role: "user",
            kind: "side-act",
            content: `Side question act: ${call.name} ${JSON.stringify(call.args)} -> ${resultText(result)}`,
            meta: { tool: call.name, args: call.args, toolCallId: call.id },
          },
        ])
      },
    },
  })
  const { usage, ...result } = looped
  return { args: result.endedBy?.args, result, usage }
}
