import type { ModelMessage, SystemModelMessage } from "ai"

import type { LlmProvider } from "./config"

/**
 * Which part of a prompt a provider may keep in its cache.
 *
 * The contract for whoever builds a prompt: **the stable material is the first
 * message, and the turn comes after it.** On Anthropic's own API (the one
 * provider that wants to be told) the instructions and that first message are
 * marked as where the cached prefix ends. Other providers get the prompt
 * unmarked: OpenAI-compatible servers that cache do it by prefix, which the
 * same ordering serves.
 *
 * - `conversation` adds a mark at the end of whatever is sent (Anthropic's
 *   automatic caching) for a tool loop over a growing conversation.
 * - `shared` is instructions the same for every call of their kind; they go
 *   first as a system block with a mark of their own.
 * - `plan` says exactly where the marks go, for a caller that knows where its
 *   prompt is stable.
 * - `ttl` is how long the marked prefix is kept.
 *
 * At most four marks are spent, which is all Anthropic allows.
 */

/**
 * How long Anthropic keeps what a mark cached: five minutes, or an hour, whose
 * write costs more. Each read renews it.
 */
export type CacheTtl = "5m" | "1h"

/**
 * The hint Anthropic's API reads on a block: cache everything up to and
 * including this. Five minutes is Anthropic's own default and is sent as no
 * `ttl` at all. Every mark of one request carries the same time.
 */
export const cacheMark = (ttl: CacheTtl = "5m") => ({
  anthropic: {
    cacheControl:
      ttl === "1h"
        ? { type: "ephemeral" as const, ttl: "1h" as const }
        : { type: "ephemeral" as const },
  },
})

/** The five-minute mark. */
export const CACHE_MARK = cacheMark("5m")

type ProviderOptions = SystemModelMessage["providerOptions"]

/**
 * An explicit plan for the marks: `system` and `messages` are indexes into the
 * system blocks (the shared one, where there is one, is block 0) and the
 * messages handed in, `end` is Anthropic's automatic mark at the end of the
 * request. With a plan exactly those marks are set and no others; `"none"` sets
 * none, for a one-shot call.
 */
export type CachePlan =
  | { system: readonly number[]; messages: readonly number[]; end: boolean }
  | "none"

/** The most marks Anthropic takes on one request. */
export const MAX_CACHE_MARKS = 4

export type CacheAsk = {
  /** Where to put the marks, instead of the defaults. */
  plan?: CachePlan
  shared?: string
  conversation?: boolean
  /** Five minutes where left out. */
  ttl?: CacheTtl
  providerOptions?: ProviderOptions
}

/** The instructions as one text, for a provider that takes no mark, and for the trace. */
export const wholeInstructions = (
  instructions: string | readonly string[],
  shared?: string,
) => {
  const own =
    typeof instructions === "string" ? instructions : instructions.join("\n\n")
  return shared ? `${shared}\n\n${own}` : own
}

/** A plan's marks on Anthropic: the blocks and messages named, and the automatic one. */
const planned = (
  plan: Exclude<CachePlan, "none">,
  blocks: readonly string[],
  messages: ModelMessage[],
  providerOptions: ProviderOptions,
  mark: typeof CACHE_MARK,
) => {
  const total = plan.system.length + plan.messages.length + (plan.end ? 1 : 0)
  if (total > MAX_CACHE_MARKS) {
    throw new RangeError(
      `A cache plan asks for ${total} marks; Anthropic allows ${MAX_CACHE_MARKS}.`,
    )
  }
  const outside = [
    ...plan.system.filter((i) => !(i in blocks)),
    ...plan.messages.filter((i) => !(i in messages)),
  ]
  if (outside.length > 0) {
    throw new RangeError(
      `A cache plan marks ${outside.join(", ")}, which is not in the prompt.`,
    )
  }
  const own = providerOptions ?? {}
  return {
    instructions: blocks.map((content, i): SystemModelMessage => ({
      role: "system",
      content,
      ...(plan.system.includes(i) ? { providerOptions: mark } : {}),
    })),
    messages: messages.map((message, i) =>
      plan.messages.includes(i)
        ? ({
            ...message,
            providerOptions: { ...message.providerOptions, ...mark },
          } as ModelMessage)
        : message,
    ),
    providerOptions: plan.end
      ? { ...own, anthropic: { ...own.anthropic, ...mark.anthropic } }
      : providerOptions,
  }
}

/** The instructions, messages and provider options to send, marked where the provider takes a mark. */
export const markCachePrefix = (
  provider: LlmProvider | undefined,
  instructions: string | readonly string[],
  messages: ModelMessage[],
  ask: CacheAsk = {},
): {
  instructions: string | SystemModelMessage | SystemModelMessage[]
  messages: ModelMessage[]
  providerOptions?: ProviderOptions
} => {
  const mark = cacheMark(ask.ttl)
  if (provider === "anthropic" && ask.plan && ask.plan !== "none") {
    const blocks =
      typeof instructions === "string" ? [instructions] : instructions
    return planned(
      ask.plan,
      ask.shared ? [ask.shared, ...blocks] : blocks,
      messages,
      ask.providerOptions,
      mark,
    )
  }
  if (provider !== "anthropic" || ask.plan === "none") {
    return {
      instructions: wholeInstructions(instructions, ask.shared),
      messages,
      providerOptions: ask.providerOptions,
    }
  }
  const system: SystemModelMessage = {
    role: "system",
    content: wholeInstructions(instructions),
    providerOptions: mark,
  }
  const marked: string | SystemModelMessage | SystemModelMessage[] = ask.shared
    ? [{ role: "system", content: ask.shared, providerOptions: mark }, system]
    : system
  const [first, ...rest] = messages
  const firstMarked = first
    ? ({
        ...first,
        providerOptions: { ...first.providerOptions, ...mark },
      } as ModelMessage)
    : undefined
  const own = ask.providerOptions ?? {}
  return {
    instructions: marked,
    messages: firstMarked ? [firstMarked, ...rest] : messages,
    providerOptions: ask.conversation
      ? { ...own, anthropic: { ...own.anthropic, ...mark.anthropic } }
      : ask.providerOptions,
  }
}
