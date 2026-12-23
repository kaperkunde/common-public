import { describe, expect, it } from "vitest"

import { fakeEmbeddings } from "./fake"

const dot = (a: Float32Array, b: Float32Array) =>
  a.reduce((sum, value, i) => sum + value * b[i]!, 0)

describe("fakeEmbeddings", () => {
  it("is deterministic, unit length and closer for shared words", async () => {
    const provider = fakeEmbeddings()
    const texts = [
      "the capital of France",
      "France, the capital",
      "boiling point of water",
    ]
    const result = await provider.embed(texts)
    const again = await provider.embed(texts)
    if (!result.ok || !again.ok) throw new Error("failed")
    const [a, b, c] = result.embeddings as [
      Float32Array,
      Float32Array,
      Float32Array,
    ]

    expect(again.embeddings).toEqual(result.embeddings)
    expect(a).toHaveLength(256)
    expect(dot(a, a)).toBeCloseTo(1, 5)
    expect(dot(a, b)).toBeGreaterThan(dot(a, c))
  })

  it("fails on demand and on empty text", async () => {
    expect(
      await fakeEmbeddings({ failWith: "RATE_LIMITED" }).embed(["a"]),
    ).toMatchObject({ ok: false, code: "RATE_LIMITED" })
    expect(await fakeEmbeddings().embed([" "])).toMatchObject({
      ok: false,
      code: "INVALID",
    })
  })
})
