import { afterEach, describe, expect, it } from "vitest"

import { NUDGE, askOneShot } from "./one-shot"
import { createRunModel } from "./run"
import { createFakeLlm, type FakeLlm, type FakeReply } from "./testing"

let llm: FakeLlm
afterEach(async () => {
  await llm.close()
})

const ask = async (replies: FakeReply[], toolChoice?: "required") => {
  const bodies: Record<string, unknown>[] = []
  let at = 0
  llm = await createFakeLlm({
    script: (request) => {
      bodies.push(request.body)
      return replies[at++]
    },
  })
  const runModel = createRunModel<null>({
    backend: {
      source: "deployment",
      baseURL: llm.baseURL,
      apiKey: "k",
      toolChoice: toolChoice ?? "auto",
    },
  })
  const answer = await askOneShot(runModel, {
    run: {
      context: null,
      model: "m",
      instructions: "Count.",
      messages: [{ role: "user", content: "How many?" }],
    },
    tool: {
      name: "count",
      description: "Answers with a number.",
      inputSchema: {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        type: "object",
        properties: { n: { type: "number" } },
      },
    },
    read: (input) => {
      const n = (input as { n?: unknown }).n
      if (n === 0) throw new Error("Zero is not a count.")
      return typeof n === "number"
        ? { ok: true, value: n }
        : { ok: false, problem: "n must be a number." }
    },
  })
  return { answer, bodies }
}

const count = (n: unknown): FakeReply => ({
  calls: [{ name: "count", args: { n } }],
})
const messagesOf = (body: Record<string, unknown>) =>
  body.messages as { role: string; content: unknown; tool_call_id?: string }[]

describe("askOneShot", () => {
  it("returns what the tool call read, asking once", async () => {
    const { answer, bodies } = await ask([count(3)], "required")
    expect(answer).toEqual({ ok: true, value: 3 })
    expect(bodies).toHaveLength(1)
    // A single step is never forced, and the dialect line stays home.
    expect(bodies[0]?.tool_choice).toBe("auto")
    expect(JSON.stringify(bodies[0])).not.toContain("$schema")
  })

  it("hands a refusal back as the tool's error, once", async () => {
    const { answer, bodies } = await ask([count("x"), count(4)])
    expect(answer).toEqual({ ok: true, value: 4 })
    const last = messagesOf(bodies[1]!).at(-1)
    expect(last?.role).toBe("tool")
    expect(last?.content).toBe("n must be a number.")
  })

  it("is refused after a second miss, with a thrown problem's words", async () => {
    const { answer, bodies } = await ask([count("x"), count(0)])
    expect(answer).toEqual({
      ok: false,
      reason: "refused",
      message: "Zero is not a count.",
    })
    expect(bodies).toHaveLength(2)
  })

  it("nudges a reply in words, and is silent after a second", async () => {
    const { answer, bodies } = await ask([{ text: "Three." }, { text: "3" }])
    expect(answer).toMatchObject({ ok: false, reason: "silent" })
    expect(messagesOf(bodies[1]!).at(-1)).toEqual({
      role: "user",
      content: NUDGE,
    })
  })

  it("answers every call said, so the next request is accepted", async () => {
    const { answer, bodies } = await ask([
      {
        calls: [
          { name: "count", args: {} },
          { name: "count", args: { n: 9 } },
        ],
      },
      count(5),
    ])
    expect(answer).toEqual({ ok: true, value: 5 })
    const results = messagesOf(bodies[1]!).filter((m) => m.role === "tool")
    expect(results).toHaveLength(2)
  })
})
