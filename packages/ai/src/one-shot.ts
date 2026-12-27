import { jsonSchema, tool, type ModelMessage, type ToolSet } from "ai"

import { withoutReasoning } from "./reasoning"
import type { ModelRun, RunModel } from "./run"

/** Said once to a model that answered in words. */
export const NUDGE =
  "Answer by calling the tool, with its arguments as the answer. Do not reply in prose."

export type OneShotAnswer<T> =
  | { ok: true; value: T }
  | { ok: false; reason: "silent" | "refused"; message: string }

/**
 * One call, one answer tool. The model is handed the tool and answers by
 * calling it; `read` is the parser. What `read` refuses goes back once, in the
 * same conversation, as the tool's error result, and a reply with no call is
 * nudged once. A second miss is returned: `silent` where the model never called
 * the tool that time, `refused` with `read`'s problem where it did. No cache
 * mark is set, since nothing reads a one-shot call's prefix again.
 */
export const askOneShot = async <C, T>(
  runModel: RunModel<C>,
  options: {
    run: Omit<ModelRun<ToolSet, C>, "tools" | "stopWhen" | "cache">
    tool: {
      name: string
      description: string
      inputSchema: Record<string, unknown>
    }
    read: (
      input: unknown,
    ) => { ok: true; value: T } | { ok: false; problem: string }
  },
): Promise<OneShotAnswer<T>> => {
  const { run, read } = options
  const { name, description } = options.tool
  // The dialect line names it for a schema reader; a provider may refuse it.
  const { $schema: _dialect, ...inputSchema } = options.tool.inputSchema
  const tools: ToolSet = {
    [name]: tool({ description, inputSchema: jsonSchema(inputSchema) }),
  }
  let messages = run.messages
  let failure = ""
  let silent = false
  for (let round = 0; round < 2; round += 1) {
    const result = await runModel({
      ...run,
      messages,
      tools,
      singleStep: true,
      cache: "none",
    })
    const call = result.toolCalls.find((one) => one.toolName === name)
    const said = withoutReasoning(
      result.response.messages.filter((one) => one.role === "assistant"),
    )
    let refusal = ""
    silent = !call
    if (call) {
      try {
        const answered = read(call.input)
        if (answered.ok) return { ok: true, value: answered.value }
        refusal = answered.problem
      } catch (error) {
        refusal = error instanceof Error ? error.message : String(error)
      }
    }
    failure = call ? refusal : "The model answered in words, not with the tool."
    // Every call said has to be answered, or the next request is refused.
    const answers = result.toolCalls.map((one) => ({
      type: "tool-result" as const,
      toolCallId: one.toolCallId,
      toolName: one.toolName,
      output: {
        type: "error-text" as const,
        value:
          one.toolCallId === call?.toolCallId
            ? refusal
            : `This call was not read. Answer with one call of ${name}.`,
      },
    }))
    const next: ModelMessage[] = [
      ...(answers.length > 0
        ? [{ role: "tool" as const, content: answers }]
        : []),
      ...(call ? [] : [{ role: "user" as const, content: NUDGE }]),
    ]
    messages = [...messages, ...said, ...next]
  }
  return { ok: false, reason: silent ? "silent" : "refused", message: failure }
}
