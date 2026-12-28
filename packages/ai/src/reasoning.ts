import type { ModelMessage } from "ai"

/**
 * A conversation as it may be sent again: its words and tool calls, without
 * what the model thought on its way to them.
 *
 * Anthropic signs a thinking block against the conversation that produced it
 * and refuses one sent back into any other, and a conversation can change in
 * front of a block it keeps: a reply from a fallback model, a compacted start,
 * instructions that have changed. So whatever is read back from storage, or
 * sent into a conversation it was not made in, goes without its reasoning. The
 * reasoning a step of a running turn needs is the SDK's to keep in memory.
 */

/** What a model thought on its way to an answer, as the SDK hands it back. */
export const REASONING_PARTS: readonly string[] = [
  "reasoning",
  "reasoning-file",
  "redacted-reasoning",
]

export type WithoutReasoningOptions = {
  /**
   * What becomes of an assistant message with nothing left in it: left out (the
   * default, as a provider may refuse an empty one), or kept with one empty
   * text part.
   */
  emptied?: "drop" | "keep"
}

export const withoutReasoning = (
  messages: readonly ModelMessage[],
  options: WithoutReasoningOptions = {},
): ModelMessage[] =>
  messages.flatMap((message): ModelMessage[] => {
    if (message.role !== "assistant" || !Array.isArray(message.content)) {
      return [message]
    }
    const content = message.content.filter(
      (part) => !REASONING_PARTS.includes(part.type),
    )
    if (content.length === message.content.length) return [message]
    if (content.length > 0) return [{ ...message, content }]
    return options.emptied === "keep"
      ? [{ ...message, content: [{ type: "text", text: "" }] }]
      : []
  })
