import { describe, expect, it } from "vitest"
import { compact, needsCompaction } from "./compact"
import {
  callOf,
  memoryStore,
  opening,
  reply,
  scriptedModel,
  testConfig,
  userMsg,
} from "./testkit"

describe("compaction", () => {
  it("is needed only past the mark", () => {
    const config = testConfig({ compaction: { atTokens: 100, ask: "" } })
    expect(needsCompaction({ tokens: 100 }, config)).toBe(false)
    expect(needsCompaction({ tokens: 101 }, config)).toBe(true)
  })

  it("re-anchors: new layers, new opening, the summary after it, a new epoch", async () => {
    const store = memoryStore({
      messages: [opening, userMsg("delta", "d"), userMsg("turn", "t")],
      tokens: 999,
    })
    const model = scriptedModel([
      reply([callOf("write_summary", { text: "So far." })]),
    ])
    const out = await compact(testConfig(), null, "t1", { model, store })
    expect(out.compacted).toBe(true)
    const thread = await store.load("t1")
    expect(thread.epoch).toBe(1)
    expect(thread.layers.map((l) => l.text)).toEqual([
      "Shared rules.",
      "The world, rebuilt.",
    ])
    expect(thread.messages.map((m) => [m.kind, m.content])).toEqual([
      ["opening", "The sheet."],
      ["summary", "So far."],
    ])
    expect(thread.tokens).toBe(0)
    // Old rows stay.
    expect(store.rows.filter((r) => r.epoch === 0)).toHaveLength(3)
    expect(model.requests[0].messages.at(-1)?.content).toBe(
      "Summarise everything.",
    )
  })

  it("leaves the thread alone when the fork gives no summary", async () => {
    const store = memoryStore({ messages: [opening], tokens: 999 })
    const model = scriptedModel([reply([]), reply([])])
    const out = await compact(testConfig(), null, "t1", { model, store })
    expect(out.compacted).toBe(false)
    expect(store.state.epoch).toBe(0)
  })
})
