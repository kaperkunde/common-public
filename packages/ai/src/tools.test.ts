import { defineTool, ok, toolError } from "@kaperkunde/mcp"
import type { ModelMessage } from "ai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"

import { runAgent } from "./agents/agent"
import { memoryStore, testConfig, userMsg } from "./agents/testkit"
import { createRunModel, type ModelRun } from "./run"
import { createFakeLlm, type FakeLlm } from "./testing"
import { modelPort, toAgentTools, toModelTools } from "./tools"

type App = { who: string }

const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
}

const greet = defineTool<z.ZodObject, App>({
  name: "greet",
  title: "Greet",
  description: "Greets somebody.",
  input: z.strictObject({ name: z.string().describe("Whom to greet.") }),
  annotations,
  run: async (args, ctx) => {
    const name = args.name as string
    if (name === "no") return toolError("Not them.", { code: "validation" })
    if (name === "boom") throw new Error("it broke")
    return ok(`Hello ${name}, from ${ctx.app.who}.`)
  },
})

const counted = defineTool<z.ZodObject, App>({
  name: "counted",
  title: "Counted",
  description: "Counts.",
  input: z.strictObject({}),
  output: z.object({ n: z.number() }),
  annotations,
  run: async () => ok({ n: 2 }),
})

const app = { who: "here" }

const execute = (
  set: ReturnType<typeof toModelTools>,
  name: string,
  input: unknown,
) => set[name]!.execute!(input, { toolCallId: "c1", messages: [] } as never)

describe("toModelTools", () => {
  it("answers in words, in structure, and with a refusal and its code", async () => {
    const set = toModelTools([greet, counted], { app })
    expect(await execute(set, "greet", { name: "Ada" })).toEqual({
      ok: true,
      text: "Hello Ada, from here.",
    })
    expect(await execute(set, "counted", {})).toEqual({ n: 2 })
    expect(await execute(set, "greet", { name: "no" })).toEqual({
      ok: false,
      error: "Not them.",
      code: "validation",
    })
    expect(await execute(set, "greet", { nom: 1 })).toMatchObject({
      ok: false,
      code: "invalid_arguments",
      error: expect.stringContaining("The arguments did not fit: "),
    })
  })

  it("tells the host of calls and answers, and a host that throws changes nothing", async () => {
    const calls: unknown[] = []
    const set = toModelTools([greet], {
      app,
      onCall: (name) => {
        calls.push(name)
        throw new Error("watcher")
      },
      onAnswer: (id, name, output) => void calls.push([id, name, output]),
    })
    await execute(set, "greet", { name: "Bo" })
    expect(calls).toEqual([
      "greet",
      ["c1", "greet", { ok: true, text: "Hello Bo, from here." }],
    ])
  })

  it("cuts a long answer and says so", async () => {
    const set = toModelTools([greet], { app, maxAnswerChars: 20 })
    const out = await execute(set, "greet", { name: "x".repeat(50) })
    expect(out).toMatch(/more characters, left out as too long/)
  })

  it("lets a fault through", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const set = toModelTools([greet], { app })
    await expect(execute(set, "greet", { name: "boom" })).rejects.toThrow(
      "it broke",
    )
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })
})

describe("toAgentTools", () => {
  const [hello, count] = toAgentTools([greet, counted], {
    app: (ctx) => ctx as App,
    write: new Set(["greet"]),
  })

  it("names what writes, and answers as the engine reads it", async () => {
    expect([hello!.kind, count!.kind]).toEqual(["write", "read"])
    expect(await hello!.call({ name: "Ada" }, app, {})).toEqual({
      content: [{ type: "text", text: "Hello Ada, from here." }],
      structuredContent: { ok: true },
    })
    expect((await count!.call({}, app, {})).structuredContent).toEqual({ n: 2 })
    expect(await hello!.call({ name: "no" }, app, {})).toEqual({
      content: [{ type: "text", text: "Not them." }],
      structuredContent: { ok: false, code: "validation", error: "Not them." },
      isError: true,
    })
  })
})

describe("modelPort", () => {
  let llm: FakeLlm | undefined
  afterEach(async () => {
    await llm?.close()
    llm = undefined
  })

  it("runs the engine over runModel, one step a call", async () => {
    const bodies: Record<string, unknown>[] = []
    let at = 0
    const replies = [
      { calls: [{ name: "greet", args: { name: "Ada" } }] },
      { calls: [{ name: "finish", args: { text: "." } }] },
    ]
    llm = await createFakeLlm({
      script: (request) => {
        bodies.push(request.body)
        return replies[at++]
      },
    })
    const runs: ModelRun<never, null>[] = []
    const runModel = createRunModel<null>({
      backend: {
        source: "deployment",
        baseURL: llm.baseURL,
        apiKey: "k",
        toolChoice: "required",
      },
      beforeCall: ({ purpose, model }) => {
        runs.push({ purpose, model } as never)
      },
    })
    const port = modelPort({
      runModel,
      run: () => ({ context: null, model: "fallback-name", userId: "u" }),
    })
    const finish = testConfig().tools.find((one) => one.name === "finish")!
    const store = memoryStore({
      messages: [{ role: "user", kind: "opening", content: "The start." }],
    })
    const out = await runAgent(
      testConfig({
        tools: [
          ...toAgentTools([greet], { app: () => app, write: new Set() }),
          finish,
        ],
      }),
      null,
      "t1",
      userMsg("turn", "go"),
      { model: port, store },
    )
    expect(out.ended).toBe("tool")
    // The thread's own model and purpose, and never a forced tool call.
    expect(runs[0]).toEqual({ purpose: "test", model: "model-a" })
    expect(bodies[0]?.tool_choice).toBe("auto")
    const sent = bodies[1]?.messages as ModelMessage[]
    expect(sent.map((m) => m.role)).toEqual([
      "system",
      "user",
      "user",
      "assistant",
      "tool",
    ])
    expect(sent.at(-1)?.content).toBe("Hello Ada, from here.")
  })

  it("cuts a long tool answer, and says a refusal's code", () => {
    const port = modelPort<null>({
      runModel: (async () => {
        throw new Error("unused")
      }) as never,
      run: () => ({ context: null }),
      maxAnswerChars: 30,
    })
    const stored = port.toolResult(
      { id: "c", name: "t", args: {} },
      {
        content: [{ type: "text", text: "y".repeat(100) }],
        structuredContent: { ok: false, code: "nope" },
        isError: true,
      },
    ) as { output: { type: string; value: string } }[]
    expect(stored[0]?.output.type).toBe("error-text")
    expect(stored[0]?.output.value).toMatch(/^Refused \(nope\): y+\n… and/)
  })
})
