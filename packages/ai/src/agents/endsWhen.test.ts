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

describe("endsWhen and an asynchronous permit", () => {
  it("does not end the turn on an ending tool whose answer says it is not over, and does on the next", async () => {
    let calls = 0
    const finish = textTool("finish", "write", {
      call: async () => {
        calls += 1
        return {
          content: [{ type: "text", text: "listed" }],
          structuredContent: { ok: true, rested: calls > 1 },
        }
      },
    })
    const config = testConfig({
      tools: [finish, textTool("write_summary", "write", { answer: true })],
      endsWhen: (_call, result) => result.structuredContent.rested === true,
    })
    const model = scriptedModel([
      reply([callOf("finish", { text: "a" })]),
      reply([callOf("finish", { text: "b" })]),
    ])
    const out = await runAgent(config, null, "t1", userMsg("turn", "go"), {
      model,
      store: memoryStore({ messages: [opening] }),
    })
    expect(out.ended).toBe("tool")
    expect(out.steps).toBe(2)
    expect(calls).toBe(2)
  })

  it("waits for a permit that answers later, and a refusal it gives is the tool's result", async () => {
    let ran = false
    const config = testConfig({
      tools: [
        textTool("act", "write", {}, () => {
          ran = true
        }),
        textTool("finish", "write"),
        textTool("write_summary", "write", { answer: true }),
      ],
      permit: async (tool) => {
        await Promise.resolve()
        return tool.name === "act" ? "Not now." : undefined
      },
    })
    const store = memoryStore({ messages: [opening] })
    const model = scriptedModel([
      reply([callOf("act", { text: "x" })]),
      reply([callOf("finish", { text: "y" })]),
    ])
    const out = await runAgent(config, null, "t1", userMsg("turn", "go"), {
      model,
      store,
    })
    expect(out.ended).toBe("tool")
    expect(ran).toBe(false)
    expect(JSON.stringify(store.rows)).toContain("Not now.")
  })
})
