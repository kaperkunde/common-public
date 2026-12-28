import { compact, needsCompaction } from "./compact"
import { forkAgent } from "./fork"
import { answerText, appendTo, retryHead } from "./session"
import type {
  AgentConfig,
  AgentMessage,
  AgentPorts,
  FeedPort,
  RunOptions,
} from "./types"

export type FeedResult = {
  chunks: number
  summarized: number
  compactions: number
  /** The host's brake stopped the feed; the cursor is where it got to. */
  stopped: boolean
  /** Another run held the thread's claim, so nothing was fed. */
  busy: boolean
}

/**
 * Brings a thread up to date from the host's data, one chunk at a time, appending only. This is
 * the lazy feed and the initial build from nothing: there is no other way to build a thread.
 * Each chunk is one raw message; where the config says to, a fork summarises it and the raw
 * message is folded into the summary. The cursor is saved after every chunk, so a stop (or a
 * crash) resumes where it left off.
 */
export const feedThread = async <Ctx>(
  config: AgentConfig<Ctx>,
  ctx: Ctx,
  threadId: string,
  feed: FeedPort,
  ports: AgentPorts,
  opts: RunOptions = {},
): Promise<FeedResult> => {
  const { store } = ports
  const out: FeedResult = {
    chunks: 0,
    summarized: 0,
    compactions: 0,
    stopped: false,
    busy: false,
  }
  if (
    !opts.holdsClaim &&
    !(await store.claim(threadId, opts.claimSeconds ?? 300))
  ) {
    return { ...out, busy: true }
  }
  try {
    for (;;) {
      const thread = await store.load(threadId)
      const chunk = await feed.next(thread, config.feed.chunkTokens)
      let tokens: number | undefined

      if (chunk.message) {
        await appendTo(store, thread, [chunk.message])
        out.chunks += 1
        const rawSeq = thread.head
        const summarize =
          config.feed.summarize === "always" ||
          (config.feed.summarize === "backlog" && chunk.more)
        const folded = summarize
          ? await summarizeChunk(config, ctx, threadId, rawSeq, ports, opts)
          : undefined
        if (folded) out.summarized += 1
        // What the last call reported is the prefix as it was before the fold, so an upper
        // bound; a raw chunk kept as it is adds its own size.
        tokens = folded
          ? folded.tokens
          : thread.tokens +
            rawTokens(chunk.message.content, config.feed.chunkTokens)
      }
      await store.setFed(threadId, chunk.fed)
      if (tokens !== undefined) await store.setTokens(threadId, tokens)

      const now = await store.load(threadId)
      if (needsCompaction(now, config)) {
        const compacted = await compact(config, ctx, threadId, ports, {
          ...opts,
          holdsClaim: true,
        })
        if (compacted.compacted) out.compactions += 1
      }
      if (!chunk.more) break
      if (opts.between && (await opts.between()) === "stop") {
        out.stopped = true
        break
      }
    }
    return out
  } finally {
    if (!opts.holdsClaim) await store.release(threadId)
  }
}

/** What a raw chunk adds to a thread: its text at four characters a token, never past a chunk. */
const rawTokens = (content: unknown, chunkTokens: number) =>
  Math.min(
    chunkTokens,
    Math.ceil(
      (typeof content === "string" ? content : JSON.stringify(content)).length /
        4,
    ),
  )

/** Fork, ask for the summary, fold the raw message at `rawSeq` into it. Undefined if none came. */
const summarizeChunk = async <Ctx>(
  config: AgentConfig<Ctx>,
  ctx: Ctx,
  threadId: string,
  rawSeq: number,
  ports: AgentPorts,
  opts: RunOptions,
): Promise<{ tokens: number } | undefined> => {
  const asked = await forkAgent(
    config,
    ctx,
    threadId,
    {
      append: [{ role: "user", kind: "note", content: config.feed.summaryAsk }],
      endsWith: "write_summary",
      maxSteps: 3,
      maxOutputTokens: opts.maxOutputTokens,
      purpose: opts.purpose,
      tag: opts.tag,
    },
    ports,
  )
  const text = answerText(asked.args)
  if (!text) return undefined

  const thread = await ports.store.load(threadId)
  const raw = thread.messages.find((m) => m.seq === rawSeq)
  const summary: Omit<AgentMessage, "seq"> = {
    role: "user",
    kind: "summary",
    content: text,
    // The events a raw message fed stay known to the host through the summary that replaced it.
    meta: { ...raw?.meta, summaryOf: rawSeq },
  }
  await retryHead(ports.store, thread, (head) =>
    ports.store.fold(threadId, head, rawSeq, rawSeq, summary),
  )
  const u = asked.usage
  return { tokens: u ? u.input + u.cacheRead + u.cacheWrite : 0 }
}
