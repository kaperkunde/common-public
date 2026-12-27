import { describe, expect, it } from "vitest"
import { forkAgent } from "./fork"
import { buildRequest } from "./layout"
import {
  callOf,
  memoryStore,
  opening,
  reply,
  scriptedModel,
  serialise,
  testConfig,
  textTool,
  userMsg,
} from "./testkit"
import type { AgentMessage } from "./types"

const base = () =>
  memoryStore({
    messages: [opening, userMsg("delta", "d1"), userMsg("turn", "t1")],
  })

const ask = [userMsg("note", "A side question.")]

describe("forkAgent", () => {
  it("sends the parent's tools, system, model and messages unchanged, then tail, then append", async () => {
    const store = base()
    const config = testConfig()
    const parent = await store.load("t1")
    const parentReq = buildRequest(parent, config, { breakpoints: "thread" })
    const tail = [
      { seq: 7, role: "user" as const, kind: "chat", content: "tail line" },
    ]
    const model = scriptedModel([reply([callOf("answer", { text: "yes" })])])
    const out = await forkAgent(
      config,
      null,
      "t1",
      { append: ask, endsWith: "answer", tail, maxSteps: 1 },
      { model, store },
    )
    expect(out.args).toEqual({ text: "yes" })
    const sent = model.requests[0]
    expect(
      serialise({
        ...sent,
        messages: sent.messages.slice(0, parent.messages.length),
        breakpoints: [],
      }),
    ).toBe(serialise({ ...parentReq, breakpoints: [] }))
    expect(
      sent.messages.slice(parent.messages.length).map((m) => m.content),
    ).toEqual(["tail line", "A side question."])
    // One mark at the parent's head; none at the end for a one-call fork.
    expect(sent.breakpoints).toEqual([{ at: "message", seq: 3 }])
    expect(store.rows).toHaveLength(3)
  })

  it("adds an end mark only when the fork may loop", async () => {
    const store = base()
    const model = scriptedModel([reply([callOf("answer", { text: "y" })])])
    await forkAgent(
      testConfig(),
      null,
      "t1",
      { append: ask, endsWith: "answer", maxSteps: 4 },
      { model, store },
    )
    expect(model.requests[0].breakpoints).toEqual([
      { at: "message", seq: 3 },
      { at: "end" },
    ])
  })

  it("refuses a write tool in a read-only fork, but lets the ending tool through", async () => {
    const store = base()
    const model = scriptedModel([
      reply([callOf("act", { text: "x" })]),
      reply([callOf("answer", { text: "no" })]),
    ])
    const out = await forkAgent(
      testConfig(),
      null,
      "t1",
      { append: ask, endsWith: "answer", maxSteps: 3 },
      { model, store },
    )
    expect(out.args).toEqual({ text: "no" })
    const second = model.requests[1].messages
    const refused = second[second.length - 1].content as { text: string }
    expect(refused.text).toBe("This is a side question: read only.")
    expect(store.rows).toHaveLength(3)
  })

  it("lets an acting fork write, and records each successful write in the parent", async () => {
    const store = base()
    const acted: string[] = []
    const config = testConfig({
      tools: [
        textTool("act", "write", {}, (a) => acted.push(a.text)),
        textTool("look", "read"),
        textTool("answer", "write", { answer: true }),
      ],
    })
    const model = scriptedModel([
      reply([
        callOf("look", { text: "q" }),
        callOf("act", { text: "did it" }),
        callOf("act", { text: 4 }),
      ]),
      reply([callOf("answer", { text: "done" })]),
    ])
    const out = await forkAgent(
      config,
      null,
      "t1",
      {
        append: ask,
        endsWith: "answer",
        mayAct: true,
        record: true,
        maxSteps: 3,
      },
      { model, store },
    )
    expect(acted).toEqual(["did it"])
    expect(out.args).toEqual({ text: "done" })
    const added = store.rows.slice(3)
    expect(added).toHaveLength(1)
    expect(added[0].kind).toBe("side-act")
    expect(String(added[0].content)).toContain("act")
    expect(added[0].meta).toMatchObject({ tool: "act" })
  })

  it("records nothing without record, even when it acts", async () => {
    const store = base()
    const model = scriptedModel([
      reply([callOf("act", { text: "x" })]),
      reply([callOf("answer", { text: "k" })]),
    ])
    await forkAgent(
      testConfig(),
      null,
      "t1",
      { append: ask, endsWith: "answer", mayAct: true, maxSteps: 3 },
      { model, store },
    )
    expect(store.rows).toHaveLength(3)
  })

  it("nudges a fork once and gives no args when it never answers", async () => {
    const store = base()
    const model = scriptedModel([reply([]), reply([])])
    const out = await forkAgent(
      testConfig(),
      null,
      "t1",
      { append: ask, endsWith: "answer", maxSteps: 4 },
      { model, store },
    )
    expect(out.args).toBeUndefined()
    expect(out.result.ended).toBe("silent")
    const seen = model.requests[1].messages as AgentMessage[]
    expect(seen[seen.length - 1].kind).toBe("note")
  })
})
