import {
  annotationsFor,
  defineTool,
  ok,
  toolError,
  type Tool,
  type ToolContext,
} from "@kaperkunde/mcp"
import { z } from "zod"

import {
  fileAgentReport,
  TEXT_DESCRIPTION,
  TOOL_DESCRIPTION,
  TOOL_NAME,
  type AgentContext,
  type AgentToolOptions,
} from "./agent"
import { MAX_TEXT } from "./limits"

export type McpToolOptions<App> = AgentToolOptions & {
  /** Whose assistant is calling: the account's id. Limits count by it. */
  caller: (app: App) => string
  /** What else to send, and which words to take out. */
  context?: (app: App) => AgentContext
  name?: string
  title?: string
}

/**
 * A `@kaperkunde/mcp` tool with which an assistant reports a problem in the
 * app. Leave it out of the catalogue when `kaido.enabled` is false.
 */
export function reportProblemTool<App = unknown>(
  options: McpToolOptions<App>,
): Tool<App> {
  return defineTool({
    name: options.name ?? TOOL_NAME,
    title: options.title ?? "Report a problem",
    description: options.description ?? TOOL_DESCRIPTION,
    input: z.object({
      text: z.string().trim().min(1).max(MAX_TEXT).describe(TEXT_DESCRIPTION),
    }),
    annotations: annotationsFor({ write: true, openWorld: true }),
    run: async ({ text }: { text: string }, ctx: ToolContext<App>) => {
      const sent = await fileAgentReport(
        options,
        options.caller(ctx.app),
        text,
        options.context?.(ctx.app) ?? {},
        ctx.signal,
      )
      return sent.ok
        ? ok("Reported. The makers of the app will look at it.")
        : toolError(sent.message, {
            code:
              sent.code === "RATE_LIMITED"
                ? "rate_limited"
                : sent.code.toLowerCase(),
          })
    },
  })
}
