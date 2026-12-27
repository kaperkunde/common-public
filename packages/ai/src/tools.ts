/**
 * The two bridges between `@kaperkunde/mcp` tools, the engine in `./agents` and
 * the AI SDK: a catalogue as the SDK's tools, a catalogue as the engine's, and
 * the engine's model port over `runModel`.
 */
import {
  toCallToolResult,
  toolError,
  validate,
  type Outcome,
  type Tool,
} from "@kaperkunde/mcp"
import { jsonSchema, tool, type ModelMessage, type ToolSet } from "ai"

import type {
  AgentTool,
  Breakpoint,
  ModelPort,
  ModelReply,
  ModelRequest,
  ToolResult,
} from "./agents/types"
import type { CachePlan } from "./cache"
import { withoutReasoning } from "./reasoning"
import type { ModelRun, RunModel } from "./run"

/** How much of a tool's answer `modelPort` hands a model, unless told otherwise. */
export const MAX_TOOL_ANSWER = 12_000

const cut = (said: string, max: number) => {
  if (said.length <= max) return said
  const left = said.length - max
  return (
    `${said.slice(0, max)}\n… and ${left.toLocaleString("en-US")} more characters,` +
    " left out as too long. Ask for less at once: fewer columns, a limit, or a narrower where."
  )
}

/**
 * One tool, run for a model: the arguments checked against the schema the tool
 * publishes (the check an MCP door makes), parsed for their defaults, then the
 * tool's own `run`. A refusal is an outcome; a fault throws.
 */
const outcomeOf = async <App>(
  definition: Tool<App>,
  app: App,
  input: unknown,
  signal: AbortSignal = new AbortController().signal,
): Promise<Outcome> => {
  const unfit = (message: string) =>
    toolError(message, { code: "invalid_arguments" })
  const problems = validate(definition.inputSchema(), input)
  if (problems.length) {
    return unfit(
      `The arguments did not fit: ${problems.join("; ")}. Nothing was done.`,
    )
  }
  const parsed = definition.input.safeParse(input)
  if (!parsed.success) {
    return unfit("The arguments did not fit. Nothing was done.")
  }
  return definition.run(parsed.data, {
    signal,
    request: {} as never,
    logAs: () => undefined,
    wantsProgress: false,
    progress: async () => undefined,
    app,
  })
}

/** An outcome as an MCP result's parts, its text in one piece. */
const answerOf = <App>(definition: Tool<App>, outcome: Outcome) => {
  const result = toCallToolResult(outcome, {
    structured: definition.outputSchema() !== undefined,
  })
  const text = result.content
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("\n")
    .trim()
  return {
    text,
    isError: Boolean(result.isError),
    code: outcome.type === "error" ? outcome.code : undefined,
    structured: result.structuredContent as Record<string, unknown> | undefined,
  }
}

/**
 * A catalogue as the AI SDK's tools, which runs them itself. A model is handed
 * the structured answer on success (`{ ok: true, text }` where a tool has no
 * output schema), and `{ ok: false, error, code }` for a refusal.
 */
export function toModelTools<App>(
  tools: readonly Tool<App>[],
  options: {
    app: App
    /** Ends a running tool; the model call's own signal where left out. */
    signal?: AbortSignal
    /** Told before each call runs. What it throws is ignored. */
    onCall?: (name: string, input: unknown) => void
    /** Told each answer, with the SDK's call id. What it throws is ignored. */
    onAnswer?: (
      callId: string | undefined,
      name: string,
      output: unknown,
    ) => void
    /** An answer longer than this, as JSON, is cut and says so. No limit where left out. */
    maxAnswerChars?: number
  },
): ToolSet {
  const { app, signal, onCall, onAnswer, maxAnswerChars } = options
  const quietly = (tell: () => void) => {
    try {
      tell()
    } catch {
      // Watching a call is never a reason for it to fail.
    }
  }
  return Object.fromEntries(
    tools.map((definition) => [
      definition.name,
      tool({
        description: definition.description,
        inputSchema: jsonSchema(definition.inputSchema() as never),
        execute: async (input: unknown, call) => {
          quietly(() => onCall?.(definition.name, input))
          let output: unknown
          try {
            const answer = answerOf(
              definition,
              await outcomeOf(
                definition,
                app,
                input,
                signal ?? call.abortSignal,
              ),
            )
            output = answer.isError
              ? { ok: false, error: answer.text, code: answer.code }
              : (answer.structured ?? { ok: true, text: answer.text })
          } catch (error) {
            // A fault, not a refusal: the model is told the call failed, and the log says why.
            console.warn(
              `[ai] tool ${definition.name} failed: ${error instanceof Error ? error.message : String(error)}`,
            )
            throw error
          }
          if (maxAnswerChars !== undefined) {
            const said = JSON.stringify(output)
            if (said.length > maxAnswerChars) {
              output = cut(said, maxAnswerChars)
            }
          }
          quietly(() => onAnswer?.(call.toolCallId, definition.name, output))
          return output
        },
      }),
    ]),
  )
}

/**
 * A catalogue as the engine's tools. `app` makes the tool's caller from the
 * run's context, and the names in `write` are the tools that change something
 * (the rest are reads, which a read-only fork may run).
 */
export function toAgentTools<App>(
  tools: readonly Tool<App>[],
  options: { app: (ctx: unknown) => App; write: ReadonlySet<string> },
): AgentTool[] {
  return tools.map((definition) => ({
    name: definition.name,
    description: definition.description,
    kind: options.write.has(definition.name) ? "write" : "read",
    inputJson: definition.inputSchema(),
    call: async (args, ctx): Promise<ToolResult> => {
      const { text, isError, code, structured } = answerOf(
        definition,
        await outcomeOf(definition, options.app(ctx), args),
      )
      return {
        content: [{ type: "text", text }],
        structuredContent: isError
          ? { ...structured, ok: false, code, error: text }
          : (structured ?? { ok: true }),
        ...(isError ? { isError: true } : {}),
      }
    },
  }))
}

/** A request's breakpoints as a cache plan: indexes into its blocks and messages. */
export function cachePlanOf(req: {
  system: readonly unknown[]
  messages: readonly { seq: number }[]
  breakpoints: readonly Breakpoint[]
}): CachePlan {
  if (req.breakpoints.length === 0) return "none"
  const plan = { system: [] as number[], messages: [] as number[], end: false }
  for (const point of req.breakpoints) {
    if (point.at === "end") {
      plan.end = true
    } else if (point.at === "system") {
      if (!(point.index in req.system)) {
        throw new RangeError(
          `Breakpoint on system layer ${point.index}, which is not there.`,
        )
      }
      plan.system.push(point.index)
    } else {
      const index = req.messages.findIndex((one) => one.seq === point.seq)
      if (index < 0) {
        throw new RangeError(
          `Breakpoint on message ${point.seq}, which is not in the request.`,
        )
      }
      plan.messages.push(index)
    }
  }
  return plan
}

/**
 * A tool as a model is handed it for one step: no executor, and without the
 * `$schema` line, which a provider may refuse.
 */
const wireTools = (tools: readonly AgentTool[]): ToolSet =>
  Object.fromEntries(
    tools.map((one) => {
      const { $schema: _dialect, ...schema } = one.inputJson
      return [
        one.name,
        tool({
          description: one.description,
          inputSchema: jsonSchema<Record<string, unknown>>(schema),
        }),
      ]
    }),
  )

const FINISH: Record<string, ModelReply["finish"]> = {
  stop: "stop",
  "tool-calls": "tool-calls",
  length: "length",
}

/**
 * The engine's model port over `runModel`: one call, one step, the engine's
 * cache marks. `run` adds what the app decides for a request (the context, the
 * model where the thread names none, a fallback, an activity line). The
 * engine's own parts (instructions, messages, tools, cache plan, `singleStep`)
 * are not the app's to replace.
 */
export function modelPort<C>(options: {
  runModel: RunModel<C>
  run: (req: ModelRequest) => Partial<ModelRun<ToolSet, C>> & { context: C }
  /** How much of a tool's answer is stored for the model; `MAX_TOOL_ANSWER`. */
  maxAnswerChars?: number
}): ModelPort {
  const max = options.maxAnswerChars ?? MAX_TOOL_ANSWER
  return {
    async complete(req) {
      const own = options.run(req)
      const model = req.model || own.model
      if (!model) {
        throw new Error("Neither the thread nor the app named a model.")
      }
      const result = await options.runModel({
        ...own,
        purpose: own.purpose ?? req.purpose,
        model,
        instructions: req.system.map((layer) => layer.text),
        messages: withoutReasoning(
          req.messages.map(
            (one) => ({ role: one.role, content: one.content }) as ModelMessage,
          ),
        ),
        tools: wireTools(req.tools),
        singleStep: true,
        cache: cachePlanOf(req),
        maxOutputTokens: req.maxOutputTokens ?? own.maxOutputTokens,
      })
      // Stored as the thread will replay it: the assistant's own, no reasoning.
      const said = withoutReasoning(
        result.response.messages.filter((one) => one.role === "assistant"),
      ).at(-1)
      const usage = result.totalUsage
      return {
        content: said?.content ?? [],
        text: result.text,
        toolCalls: result.toolCalls.map((call) => ({
          id: call.toolCallId,
          name: call.toolName,
          args: call.input,
        })),
        finish: FINISH[result.finishReason] ?? "other",
        usage: {
          // The whole prefix: the SDK counts the cached tokens inside the input.
          input: usage.inputTokens ?? 0,
          cacheRead: usage.inputTokenDetails?.cacheReadTokens ?? 0,
          cacheWrite: usage.inputTokenDetails?.cacheWriteTokens ?? 0,
          output: usage.outputTokens ?? 0,
        },
      }
    },
    toolResult(call, result) {
      const text = result.content
        .map((part) => part.text)
        .join("\n")
        .trim()
      const code = result.structuredContent?.code
      const value = cut(
        result.isError
          ? `Refused${typeof code === "string" ? ` (${code})` : ""}: ${text}`
          : text,
        max,
      )
      return [
        {
          type: "tool-result",
          toolCallId: call.id,
          toolName: call.name,
          output: result.isError
            ? { type: "error-text", value }
            : { type: "text", value },
        },
      ]
    },
  }
}
