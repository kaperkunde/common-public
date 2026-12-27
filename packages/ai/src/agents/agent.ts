import { compact, needsCompaction } from "./compact"
import { buildRequest } from "./layout"
import { runLoop } from "./loop"
import { appendTo, asList } from "./session"
import type {
  AgentConfig,
  AgentMessage,
  AgentPorts,
  AgentResult,
  RunOptions,
} from "./types"

const CLAIM_SECONDS = 300

/**
 * One run on a long-lived thread: claim it, compact it if it is over the mark, append the
 * input, then call and run tools until an ending tool succeeds, the steps run out, or the host
 * says stop. Every reply and every tool result is stored as it finishes.
 */
export const runAgent = async <Ctx>(
  config: AgentConfig<Ctx>,
  ctx: Ctx,
  threadId: string,
  input: Omit<AgentMessage, "seq"> | Omit<AgentMessage, "seq">[],
  ports: AgentPorts,
  opts: RunOptions = {},
): Promise<AgentResult> => {
  const { store, model } = ports
  if (
    !opts.holdsClaim &&
    !(await store.claim(threadId, opts.claimSeconds ?? CLAIM_SECONDS))
  ) {
    return { ended: "stopped", steps: 0, calls: [], text: "", busy: true }
  }
  try {
    let thread = await store.load(threadId)
    if (needsCompaction(thread, config)) {
      const compacted = await compact(config, ctx, threadId, ports, {
        ...opts,
        holdsClaim: true,
      })
      if (compacted.compacted) thread = await store.load(threadId)
    }
    await appendTo(store, thread, asList(input))

    const { usage: _usage, ...result } = await runLoop({
      config,
      ctx,
      model,
      ends: config.ends,
      fork: false,
      mayAct: true,
      maxSteps: config.maxSteps,
      between: opts.between,
      transcript: {
        request: () =>
          buildRequest(thread, config, {
            breakpoints: "thread",
            purpose: opts.purpose,
            maxOutputTokens: opts.maxOutputTokens,
            tag: opts.tag,
          }),
        add: (messages) => appendTo(store, thread, messages),
        onReply: async ({ usage }) => {
          const tokens = usage.input + usage.cacheRead + usage.cacheWrite
          thread.tokens = tokens
          await store.setTokens(threadId, tokens)
        },
      },
    })
    return result
  } finally {
    if (!opts.holdsClaim) await store.release(threadId)
  }
}
