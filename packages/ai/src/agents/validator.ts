import { buildRequest } from "./layout"
import type {
  AgentMessage,
  AgentPorts,
  AgentTool,
  Layer,
  ModelRequest,
} from "./types"

export class ValidatorSilent extends Error {}

const VERDICT: AgentTool = {
  name: "verdict",
  description: "Answer the question: yes or no.",
  kind: "read",
  inputJson: {
    type: "object",
    properties: { yes: { type: "boolean" } },
    required: ["yes"],
    additionalProperties: false,
  },
  call: async (args) => ({
    content: [{ type: "text", text: "Noted." }],
    structuredContent: { ok: true, args: args as Record<string, unknown> },
  }),
}

const yesOf = (args: unknown): boolean | undefined => {
  if (typeof args !== "object" || args === null) return undefined
  const yes = (args as { yes?: unknown }).yes
  return typeof yes === "boolean" ? yes : undefined
}

/**
 * One discrete question on the same context, put to a small model with one tool and no cache
 * marks. A reply without a verdict is asked once more; a second one throws.
 */
export const askYesNo = async (
  model: string,
  system: Layer[],
  context: Omit<AgentMessage, "seq">[],
  question: string,
  ports: Pick<AgentPorts, "model">,
  opts: { purpose?: string; maxOutputTokens?: number; tag?: unknown } = {},
): Promise<boolean> => {
  const messages: AgentMessage[] = [
    ...context,
    { role: "user" as const, kind: "ask", content: question },
  ].map((m, i) => ({ ...m, seq: i + 1 }))
  const request: ModelRequest = buildRequest(
    { model, layers: system, messages },
    { tools: [VERDICT], purpose: opts.purpose ?? "validator" },
    {
      breakpoints: "none",
      maxOutputTokens: opts.maxOutputTokens,
      tag: opts.tag,
    },
  )
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const reply = await ports.model.complete(request)
    const call = reply.toolCalls.find((c) => c.name === VERDICT.name)
    const yes = yesOf(call?.args)
    if (yes !== undefined) return yes
  }
  throw new ValidatorSilent("The validator gave no verdict.")
}
