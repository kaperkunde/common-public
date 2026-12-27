import { forkAgent } from "./fork"
import { answerText, retryHead } from "./session"
import type {
  AgentConfig,
  AgentMessage,
  AgentPorts,
  AgentThread,
  ModelReply,
  RunOptions,
} from "./types"

export const needsCompaction = <Ctx>(
  thread: Pick<AgentThread, "tokens">,
  config: Pick<AgentConfig<Ctx>, "compaction">,
): boolean =>
  config.compaction.atTokens > 0 && thread.tokens > config.compaction.atTokens

export type CompactResult = { compacted: boolean; usage?: ModelReply["usage"] }

/**
 * The thread's only way of getting shorter: a fork is asked for a summary of it, and then a new
 * epoch begins with the layers and opening built afresh and the summary after them. Old rows
 * stay. A fork that gives no summary leaves the thread as it was.
 */
export const compact = async <Ctx>(
  config: AgentConfig<Ctx>,
  ctx: Ctx,
  threadId: string,
  ports: AgentPorts,
  opts: RunOptions = {},
): Promise<CompactResult> => {
  const asked = await forkAgent(
    config,
    ctx,
    threadId,
    {
      append: [{ role: "user", kind: "note", content: config.compaction.ask }],
      endsWith: "write_summary",
      maxSteps: 3,
      maxOutputTokens: opts.maxOutputTokens,
      purpose: opts.purpose,
      tag: opts.tag,
    },
    ports,
  )
  const text = answerText(asked.args)
  if (!text) return { compacted: false, usage: asked.usage }

  const [layers, opening] = await Promise.all([
    config.layers(ctx),
    config.opening(ctx),
  ])
  const thread = await ports.store.load(threadId)
  const summary: Omit<AgentMessage, "seq"> = {
    role: "user",
    kind: "summary",
    content: text,
    meta: { summaryOf: "epoch", epoch: thread.epoch },
  }
  await retryHead(ports.store, thread, (head) =>
    ports.store.newEpoch(threadId, head, layers, [...opening, summary]),
  )
  // The size of the new prefix is not known until the next call reports it.
  await ports.store.setTokens(threadId, 0)
  return { compacted: true, usage: asked.usage }
}
