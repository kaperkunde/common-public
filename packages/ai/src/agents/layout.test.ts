import { describe, expect, it } from "vitest"
import { buildRequest, threadBreakpoints } from "./layout"
import { testConfig, textTool } from "./testkit"
import type { AgentMessage, AgentThread } from "./types"

const msg = (
  seq: number,
  kind: string,
  role: AgentMessage["role"] = "user",
): AgentMessage => ({
  seq,
  role,
  kind,
  content: kind,
})

const thread = (over: Partial<AgentThread> = {}): AgentThread => ({
  id: "t",
  kind: "test",
  model: "m",
  epoch: 0,
  head: 3,
  tokens: 0,
  layers: [
    { id: "a", text: "A" },
    { id: "b", text: "B" },
  ],
  messages: [msg(1, "opening"), msg(2, "delta"), msg(3, "turn")],
  fed: null,
  ...over,
})

describe("layout", () => {
  it("orders tools by name, then system layers, then messages by seq", () => {
    const config = testConfig({
      tools: [
        textTool("zed", "read"),
        textTool("alpha", "read"),
        textTool("mid", "read"),
      ],
    })
    const req = buildRequest(
      thread({ messages: [msg(3, "x"), msg(1, "opening")] }),
      config,
      {
        breakpoints: "thread",
      },
    )
    expect(req.tools.map((t) => t.name)).toEqual(["alpha", "mid", "zed"])
    expect(req.system.map((l) => l.id)).toEqual(["a", "b"])
    expect(req.messages.map((m) => m.seq)).toEqual([1, 3])
    expect(req.model).toBe("m")
    expect(req.purpose).toBe("test")
  })

  it("marks the first layer, the last layer, the opening and the end: four at most", () => {
    const marks = threadBreakpoints(
      [
        { id: "a", text: "" },
        { id: "b", text: "" },
        { id: "c", text: "" },
      ],
      thread().messages,
    )
    expect(marks).toEqual([
      { at: "system", index: 0 },
      { at: "system", index: 2 },
      { at: "message", seq: 1 },
      { at: "end" },
    ])
  })

  it("never exceeds four, and omits what is not there", () => {
    expect(
      threadBreakpoints([{ id: "a", text: "" }], [msg(1, "delta")]),
    ).toEqual([{ at: "system", index: 0 }, { at: "end" }])
    expect(threadBreakpoints([], [])).toEqual([{ at: "end" }])
    const many = threadBreakpoints(
      Array.from({ length: 9 }, (_, i) => ({ id: `${i}`, text: "" })),
      thread().messages,
    )
    expect(many.length).toBeLessThanOrEqual(4)
  })

  it("has no marks for a one-shot", () => {
    const req = buildRequest(thread(), testConfig(), { breakpoints: "none" })
    expect(req.breakpoints).toEqual([])
  })

  it("keeps the last message the volatile one", () => {
    const t = thread()
    t.messages = [...t.messages, msg(4, "ask")]
    const req = buildRequest(t, testConfig(), { breakpoints: "thread" })
    expect(req.messages[req.messages.length - 1].kind).toBe("ask")
  })
})
