import { fail, type Result } from "@kaperkunde/next-kit"
import {
  checkRateLimit,
  refundRateLimit,
  type RateLimit,
} from "@kaperkunde/security"

import type { Filed, Kaido } from "./client"
import { agentReport, type MetadataValue } from "./report"

/** What the MCP tool and the AI tool share. */

export const TOOL_NAME = "report_problem"
export const TOOL_DESCRIPTION =
  "Use this when something in this app is broken or missing and its makers should know: a tool that fails, a wrong answer, a limit that makes no sense. It files a report with them; nobody answers here. Do not use it for the person's own mistakes, or twice for the same problem."
export const TEXT_DESCRIPTION =
  "What went wrong, in plain words: what was tried, what happened, what should have. No names, addresses, passwords or quotes from people."

const DEFAULT_LIMIT: RateLimit = { max: 5, windowMs: 60 * 60_000 }

export type AgentToolOptions = {
  kaido: Kaido
  /** The agent's name in Kaido: "assistant", "mcp". */
  agent: string
  /** Reports taken from one caller. 5 an hour. */
  limit?: RateLimit
  /** The tool's description, when the app has better words. */
  description?: string
}

export type AgentContext = {
  /** Which model wrote it. */
  model?: string
  metadata?: Record<string, MetadataValue | undefined>
  /** The app's own words to take out. When it throws, nothing is sent. */
  hide?: () => Promise<readonly string[]> | readonly string[]
}

export const fileAgentReport = async (
  { kaido, agent, limit = DEFAULT_LIMIT }: AgentToolOptions,
  caller: string,
  text: string,
  { model, metadata, hide }: AgentContext,
  signal?: AbortSignal,
): Promise<Result<Filed>> => {
  const report = agentReport({
    agent,
    caller,
    text,
    model,
    metadata,
    hide: await hide?.(),
  })
  const key = `kaido:${report.reporter}`
  if (!checkRateLimit(key, limit).allowed)
    return fail(
      "RATE_LIMITED",
      "Enough problems have been reported for now. Carry on, and do not try again.",
    )
  const sent = await kaido.send(report, { signal })
  if (sent.ok) return sent
  refundRateLimit(key)
  // Kaido's side of it is for the app's log, not for a model to work on.
  return fail(
    sent.code,
    "The report could not be sent. Carry on without it, and do not try again.",
  )
}
