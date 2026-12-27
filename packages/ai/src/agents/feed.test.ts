import { describe, expect, it } from "vitest"
import { feedThread } from "./feed"
import {
  callOf,
  memoryStore,
  opening,
  reply,
  scriptedModel,
  testConfig,
  userMsg,
} from "./testkit"
import type { AgentThread, FeedPort } from "./types"

/** Three chunks of data, read from the thread's own cursor. */
const chunks = (n: number): FeedPort => ({
  async next(thread: AgentThread) {
    const at = typeof thread.fed === "number" ? thread.fed : 0
    return {
      message: userMsg("delta", `chunk ${at + 1}`, { ids: [at + 1] }),
      fed: at + 1,
      more: at + 1 < n,
    }
  },
})

const summary = (text: string) => reply([callOf("write_summary", { text })])

describe("feedThread", () => {
  it("with summarize always: three chunks, three summaries, three raw messages folded", async () => {
    const store = memoryStore({ messages: [opening] })
    const model = scriptedModel([summary("s1"), summary("s2"), summary("s3")])
    const out = await feedThread(testConfig(), null, "t1", chunks(3), {
      model,
      store,
    })
    expect(out).toMatchObject({ chunks: 3, summarized: 3, stopped: false })
    const thread = await store.load("t1")
    expect(thread.messages.map((m) => m.content)).toEqual([
      "The sheet.",
      "s1",
      "s2",
      "s3",
    ])
    expect(store.rows.filter((r) => r.foldedInto !== undefined)).toHaveLength(3)
    // The event ids a raw chunk fed live on in its summary.
    expect(thread.messages[1].meta).toMatchObject({ ids: [1] })
    expect(store.state.fed).toBe(3)
    expect(store.state.claimed).toBe(false)
  })

  it("with summarize backlog: all but the last chunk are summarised", async () => {
    const store = memoryStore({ messages: [opening] })
    const model = scriptedModel([summary("s1"), summary("s2")])
    const config = testConfig({
      feed: { chunkTokens: 1000, summarize: "backlog", summaryAsk: "Sum." },
    })
    const out = await feedThread(config, null, "t1", chunks(3), {
      model,
      store,
    })
    expect(out.summarized).toBe(2)
    const thread = await store.load("t1")
    expect(thread.messages.map((m) => m.content)).toEqual([
      "The sheet.",
      "s1",
      "s2",
      "chunk 3",
    ])
  })

  it("a summary fork sees the raw chunk it is asked about", async () => {
    const store = memoryStore({ messages: [opening] })
    const model = scriptedModel([summary("s1")])
    await feedThread(testConfig(), null, "t1", chunks(1), { model, store })
    const seen = model.requests[0].messages.map((m) => m.content)
    expect(seen).toEqual(["The sheet.", "chunk 1", "Summarise this."])
  })

  it("stops when between says stop, and a second call resumes from the cursor", async () => {
    const store = memoryStore({ messages: [opening] })
    const model = scriptedModel([summary("s1"), summary("s2"), summary("s3")])
    const config = testConfig()
    const first = await feedThread(
      config,
      null,
      "t1",
      chunks(3),
      { model, store },
      { between: () => "stop" },
    )
    expect(first).toMatchObject({ chunks: 1, stopped: true })
    expect(store.state.fed).toBe(1)
    const second = await feedThread(config, null, "t1", chunks(3), {
      model,
      store,
    })
    expect(second.chunks).toBe(2)
    expect(store.state.fed).toBe(3)
    const thread = await store.load("t1")
    expect(thread.messages.map((m) => m.content)).toEqual([
      "The sheet.",
      "s1",
      "s2",
      "s3",
    ])
  })

  it("counts a raw chunk kept as it is by its own size, not by a whole chunk (#272)", async () => {
    const store = memoryStore({ messages: [opening], tokens: 0 })
    const config = testConfig({
      feed: { chunkTokens: 1000, summarize: "backlog", summaryAsk: "Sum." },
    })
    await feedThread(config, null, "t1", chunks(1), {
      model: scriptedModel([]),
      store,
    })
    // "chunk 1" is a handful of characters; a whole chunk would have been 1000.
    expect(store.state.tokens).toBeGreaterThan(0)
    expect(store.state.tokens).toBeLessThan(10)
  })

  it("a compaction in the middle starts a new epoch and the feed carries on", async () => {
    const store = memoryStore({ messages: [opening], tokens: 0 })
    // Chunk 1 is summarised by a fork that reports a prefix over the mark; then the feed compacts.
    const over = reply([callOf("write_summary", { text: "s1" })], "", {
      input: 500,
      cacheRead: 0,
      cacheWrite: 0,
      output: 1,
    })
    const model = scriptedModel([over, summary("everything"), summary("s2")])
    const config = testConfig({
      compaction: { atTokens: 100, ask: "Compact." },
    })
    const out = await feedThread(config, null, "t1", chunks(2), {
      model,
      store,
    })
    expect(out.compactions).toBe(1)
    expect(out.chunks).toBe(2)
    const thread = await store.load("t1")
    expect(thread.epoch).toBe(1)
    expect(thread.messages.map((m) => m.content)).toEqual([
      "The sheet.",
      "everything",
      "s2",
    ])
    expect(store.state.fed).toBe(2)
  })

  it("keeps a raw chunk when the summary fork gives nothing", async () => {
    const store = memoryStore({ messages: [opening] })
    const model = scriptedModel([reply([]), reply([])])
    const out = await feedThread(testConfig(), null, "t1", chunks(1), {
      model,
      store,
    })
    expect(out.summarized).toBe(0)
    const thread = await store.load("t1")
    expect(thread.messages.map((m) => m.content)).toEqual([
      "The sheet.",
      "chunk 1",
    ])
  })

  it("retries a lost head condition without duplicating the chunk", async () => {
    const store = memoryStore({ messages: [opening] })
    store.intrude([userMsg("note", "other writer")])
    const model = scriptedModel([summary("s1")])
    await feedThread(testConfig(), null, "t1", chunks(1), { model, store })
    const contents = store.rows.map((r) => r.content)
    expect(contents.filter((c) => c === "chunk 1")).toHaveLength(1)
    expect(contents).toContain("other writer")
  })
})
