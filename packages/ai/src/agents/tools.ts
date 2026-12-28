import type {
  AgentConfig,
  AgentTool,
  RunInfo,
  ToolCall,
  ToolResult,
} from "./types"

/** A refusal in words, as a tool result the model reads and carries on from. */
export const refusal = (text: string, code = "refused"): ToolResult => ({
  content: [{ type: "text", text }],
  structuredContent: { ok: false, code, error: text },
  isError: true,
})

export const resultText = (result: ToolResult): string =>
  result.content.map((part) => part.text).join("\n")

/**
 * The module's own rules for a call, before the configuration's `permit`: an answer tool
 * outside a fork, and a write in a read-only fork.
 */
export const moduleRefusal = (
  tool: AgentTool,
  run: RunInfo,
): string | undefined => {
  if (tool.answer && !run.fork) return "Only a fork answers with this."
  if (
    run.fork &&
    tool.kind === "write" &&
    !run.mayAct &&
    tool.name !== run.endsWith
  ) {
    return "This is a side question: read only."
  }
  return undefined
}

/**
 * Runs one tool call. Whatever goes wrong -- an unknown name, a refusal, a refused argument
 * (the tool's own `call` answers those), a throw -- comes back as the tool's result, so the
 * loop always has something to store and goes on.
 */
export const runTool = async <Ctx>(
  config: AgentConfig<Ctx>,
  ctx: Ctx,
  call: ToolCall,
  run: RunInfo,
): Promise<ToolResult> => {
  const tool = config.tools.find((t) => t.name === call.name)
  if (!tool) {
    const names = config.tools.map((t) => t.name).join(", ")
    return refusal(
      `There is no tool named ${call.name}. Use one of: ${names}.`,
      "unknown_tool",
    )
  }
  try {
    const refused =
      moduleRefusal(tool, run) ??
      (await config.permit?.(tool, call.args, run, ctx))
    if (refused) return refusal(refused)
    const result = await tool.call(call.args, ctx, { toolCallId: call.id, run })
    if (!result || !Array.isArray(result.content)) {
      return refusal(`The tool ${call.name} gave no answer.`, "tool_error")
    }
    return result
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return refusal(`The tool ${call.name} failed: ${message}`, "tool_error")
  }
}
