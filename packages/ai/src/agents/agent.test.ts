import { describe, expect, it } from "vitest"
import { runAgent } from "./agent"
import {
  callOf,
  memoryStore,
  opening,
  reply,
  scriptedModel,
  testConfig,
  textTool,
  userMsg,
} from "./testkit"

const start = () => memoryStore({ messages: [opening] })

describe("runAgent", () => {
  it("runs a two-step tool loop, ending on an ends tool, storing each step before the next call", async () => {
    const store = start()
    const stored: number[] = []
    const model = scriptedModel(
      [
        reply([callOf("look", { text: "x" })]),
        reply([callOf("finish", { text: "done" })]),
      ],
      () => stored.push(store.rows.length),
    )
    const out = await runAgent(
      testConfig(),
      null,
      "t1",
      userMsg("turn", "go"),
      {
        model,
        store,
      },
    )
    expect(out.ended).toBe("tool")
    expect(out.endedBy?.name).toBe("finish")
    expect(out.steps).toBe(2)
    // opening + input, then (assistant + tool) per step: the second call saw all four stored.
    expect(stored).toEqual([2, 4])
    expect(store.rows.map((r) => r.role)).toEqual([
      "user",
      "user",
      "assistant",
      "tool",
      "assistant",
      "tool",
    ])
    expect(store.state.claimed).toBe(false)
  })

  it("sets the thread's tokens from the reply's usage", async () => {
    const store = start()
    const model = scriptedModel([
      reply([callOf("finish", { text: "." })], "", {
        input: 10,
        cacheRead: 200,
        cacheWrite: 30,
        output: 5,
      }),
    ])
    await runAgent(testConfig(), null, "t1", userMsg("turn", "go"), {
      model,
      store,
    })
    expect(store.state.tokens).toBe(240)
  })

  it("answers a refused argument, a thrown tool and a permit refusal as results and goes on", async () => {
    const store = start()
    const config = testConfig({
      tools: [
        textTool("act", "write"),
        textTool("boom", "read", {
          call: async () => {
            throw new Error("it broke")
          },
        }),
        textTool("finish", "write"),
        textTool("secret", "write"),
      ],
      permit: (tool) => (tool.name === "secret" ? "Not now." : undefined),
    })
    const model = scriptedModel([
      reply([
        callOf("act", { text: 3 }),
        callOf("boom"),
        callOf("secret", { text: "a" }),
        callOf("nothing"),
      ]),
      reply([callOf("finish", { text: "ok" })]),
    ])
    const out = await runAgent(config, null, "t1", userMsg("turn", "go"), {
      model,
      store,
    })
    expect(out.ended).toBe("tool")
    const results = store.rows.filter((r) => r.role === "tool")
    const texts = results.map((r) => (r.content as { text: string }).text)
    expect(texts[0]).toContain("Refused: text must be a string")
    expect(texts[1]).toContain("it broke")
    expect(texts[2]).toBe("Not now.")
    expect(texts[3]).toContain("no tool named nothing")
    expect(
      results
        .slice(0, 4)
        .every((r) => (r.content as { isError: boolean }).isError),
    ).toBe(true)
  })

  it("keeps going when the ending tool fails", async () => {
    const store = start()
    const model = scriptedModel([
      reply([callOf("finish", { text: 1 })]),
      reply([callOf("finish", { text: "fine" })]),
    ])
    const out = await runAgent(
      testConfig(),
      null,
      "t1",
      userMsg("turn", "go"),
      {
        model,
        store,
      },
    )
    expect(out.steps).toBe(2)
    expect(out.ended).toBe("tool")
  })

  it("nudges once when no tool is called, then ends silent on a second miss", async () => {
    const store = start()
    const model = scriptedModel([reply([], "hm"), reply([], "still hm")])
    const out = await runAgent(
      testConfig(),
      null,
      "t1",
      userMsg("turn", "go"),
      {
        model,
        store,
      },
    )
    expect(out.ended).toBe("silent")
    expect(out.steps).toBe(2)
    expect(store.rows.filter((r) => r.kind === "note")).toHaveLength(1)
  })

  it("recovers after one nudge", async () => {
    const store = start()
    const model = scriptedModel([
      reply([]),
      reply([callOf("finish", { text: "." })]),
    ])
    const out = await runAgent(
      testConfig(),
      null,
      "t1",
      userMsg("turn", "go"),
      {
        model,
        store,
      },
    )
    expect(out.ended).toBe("tool")
    expect(store.rows.filter((r) => r.kind === "note")).toHaveLength(1)
  })

  it("ends on steps at maxSteps", async () => {
    const store = start()
    const model = scriptedModel([
      reply([callOf("look", { text: "a" })]),
      reply([callOf("look", { text: "b" })]),
    ])
    const out = await runAgent(
      testConfig({ maxSteps: 2 }),
      null,
      "t1",
      userMsg("turn", "go"),
      { model, store },
    )
    expect(out.ended).toBe("steps")
  })

  it("stops when between says stop", async () => {
    const store = start()
    const model = scriptedModel([
      reply([callOf("look", { text: "a" })]),
      reply([callOf("finish", { text: "." })]),
    ])
    const out = await runAgent(
      testConfig(),
      null,
      "t1",
      userMsg("turn", "go"),
      { model, store },
      { between: () => "stop" },
    )
    expect(out.ended).toBe("stopped")
    expect(out.steps).toBe(1)
  })

  it("refuses an answer tool outside a fork", async () => {
    const store = start()
    const model = scriptedModel([
      reply([callOf("write_summary", { text: "s" })]),
      reply([callOf("finish", { text: "." })]),
    ])
    await runAgent(testConfig(), null, "t1", userMsg("turn", "go"), {
      model,
      store,
    })
    const first = store.rows.find((r) => r.role === "tool")
    expect((first?.content as { text: string }).text).toBe(
      "Only a fork answers with this.",
    )
  })

  it("does nothing when another run holds the claim", async () => {
    const store = start()
    store.state.claimed = true
    const model = scriptedModel([])
    const out = await runAgent(
      testConfig(),
      null,
      "t1",
      userMsg("turn", "go"),
      {
        model,
        store,
      },
    )
    expect(out.busy).toBe(true)
    expect(model.requests).toHaveLength(0)
    expect(store.state.claimed).toBe(true)
  })

  it("retries a lost head condition from a fresh load without duplicating a row", async () => {
    const store = start()
    store.intrude([userMsg("note", "someone else")])
    const model = scriptedModel([reply([callOf("finish", { text: "." })])])
    await runAgent(testConfig(), null, "t1", userMsg("turn", "go"), {
      model,
      store,
    })
    const kinds = store.rows.map((r) => r.kind)
    expect(kinds.filter((k) => k === "note")).toHaveLength(1)
    expect(kinds.filter((k) => k === "turn" && true)).toHaveLength(2) // input + assistant
    expect(store.rows.map((r) => r.seq)).toEqual([1, 2, 3, 4, 5])
    // The model saw the other writer's row before the thread went on.
    expect(model.requests[0].messages.map((m) => m.kind)).toContain("note")
  })

  it("compacts first when the thread is over the mark", async () => {
    const store = memoryStore({
      messages: [opening, userMsg("delta", "d")],
      tokens: 500,
    })
    const config = testConfig({
      compaction: { atTokens: 100, ask: "Summarise." },
    })
    const model = scriptedModel([
      reply([callOf("write_summary", { text: "The story." })]),
      reply([callOf("finish", { text: "." })]),
    ])
    await runAgent(config, null, "t1", userMsg("turn", "go"), { model, store })
    expect(store.state.epoch).toBe(1)
    expect(model.requests[1].messages[0].content).toBe("The sheet.")
    expect(model.requests[1].messages[1].content).toBe("The story.")
  })
})
