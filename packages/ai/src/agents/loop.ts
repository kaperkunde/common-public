import { runTool } from "./tools"
import type {
  AgentConfig,
  AgentMessage,
  AgentResult,
  AgentTool,
  ModelPort,
  ModelReply,
  ModelRequest,
  ToolCall,
  ToolResult,
} from "./types"

/** Where a loop reads its request from and puts what happens: a stored thread, or a fork's memory. */
export type Transcript = {
  request(): ModelRequest
  add(messages: Omit<AgentMessage, "seq">[]): Promise<void>
  onReply?(reply: ModelReply): Promise<void>
  afterTool?(
    tool: AgentTool | undefined,
    call: ToolCall,
    result: ToolResult,
  ): Promise<void>
}

export type LoopSpec<Ctx> = {
  config: AgentConfig<Ctx>
  ctx: Ctx
  model: ModelPort
  transcript: Transcript
  /** Tool names whose successful call ends the run. */
  ends: string[]
  fork: boolean
  mayAct: boolean
  endsWith?: string
  maxSteps: number
  between?: () => Promise<"stop" | void> | "stop" | void
}

export type LoopResult = AgentResult & { usage?: ModelReply["usage"] }

export const nudgeText = (ends: string[]): string =>
  `You ended your turn without calling a tool. Finish by calling one of: ${ends.join(", ")}.`

/** The one loop: call, store the reply, run its tools one by one, stop on an ending tool. */
export const runLoop = async <Ctx>(
  spec: LoopSpec<Ctx>,
): Promise<LoopResult> => {
  const { transcript, model } = spec
  const calls: ToolCall[] = []
  const texts: string[] = []
  let usage: ModelReply["usage"] | undefined
  let steps = 0
  let nudged = false
  const done = (
    ended: AgentResult["ended"],
    endedBy?: ToolCall,
  ): LoopResult => ({
    ended,
    endedBy,
    steps,
    calls,
    text: texts.filter(Boolean).join("\n"),
    usage,
  })

  while (steps < spec.maxSteps) {
    if (steps > 0 && spec.between && (await spec.between()) === "stop") {
      return done("stopped")
    }
    const reply = await model.complete(transcript.request())
    steps += 1
    usage = reply.usage
    texts.push(reply.text)
    await transcript.onReply?.(reply)
    await transcript.add([
      { role: "assistant", kind: "turn", content: reply.content },
    ])

    if (reply.toolCalls.length === 0) {
      if (spec.ends.length > 0 && !nudged) {
        nudged = true
        await transcript.add([
          { role: "user", kind: "note", content: nudgeText(spec.ends) },
        ])
        continue
      }
      return done("silent")
    }

    let endedBy: ToolCall | undefined
    for (const call of reply.toolCalls) {
      calls.push(call)
      const result = await runTool(spec.config, spec.ctx, call, {
        fork: spec.fork,
        mayAct: spec.mayAct,
        step: steps,
        endsWith: spec.endsWith,
      })
      await transcript.add([
        {
          role: "tool",
          kind: "tool-result",
          content: model.toolResult(call, result),
          meta: {
            toolCallId: call.id,
            tool: call.name,
            isError: !!result.isError,
          },
        },
      ])
      await transcript.afterTool?.(
        spec.config.tools.find((t) => t.name === call.name),
        call,
        result,
      )
      if (
        !endedBy &&
        spec.ends.includes(call.name) &&
        !result.isError &&
        (spec.config.endsWhen?.(call, result) ?? true)
      ) {
        endedBy = call
      }
    }
    if (endedBy) return done("tool", endedBy)
  }
  return done("steps")
}
