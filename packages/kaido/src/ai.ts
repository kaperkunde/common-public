import { tool, type Tool } from "ai"
import { z } from "zod"

import {
  fileAgentReport,
  TEXT_DESCRIPTION,
  TOOL_DESCRIPTION,
  type AgentContext,
  type AgentToolOptions,
} from "./agent"
import { MAX_TEXT } from "./limits"

export type AiToolOptions = AgentToolOptions &
  AgentContext & {
    /** Whom the agent works for: an account's or a team's id. Limits count by it. */
    caller: string
  }

export type AiToolAnswer = { ok: true } | { ok: false; message: string }

/**
 * An AI SDK tool with which the app's own agent reports a problem. It
 * answers in words also when the report was not sent, so a failure never ends
 * the agent's turn. Leave it out of the tools when `kaido.enabled` is false.
 */
export const reportProblemTool = (
  options: AiToolOptions,
): Tool<{ text: string }, AiToolAnswer> =>
  tool({
    description: options.description ?? TOOL_DESCRIPTION,
    inputSchema: z.object({
      text: z.string().trim().min(1).max(MAX_TEXT).describe(TEXT_DESCRIPTION),
    }),
    execute: async ({ text }, { abortSignal }): Promise<AiToolAnswer> => {
      const sent = await fileAgentReport(
        options,
        options.caller,
        text,
        options,
        abortSignal,
      )
      return sent.ok ? { ok: true } : { ok: false, message: sent.message }
    },
  })
