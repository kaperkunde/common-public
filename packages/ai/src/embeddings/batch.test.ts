import { describe, expect, it } from "vitest"

import { batchTexts, estimateTokens } from "./batch"

describe("batchTexts", () => {
  it("splits on the item limit, keeping order", () => {
    expect(batchTexts(["a", "b", "c"], 2, 1000)).toEqual([["a", "b"], ["c"]])
  })

  it("splits on the token limit and sends an oversized text alone", () => {
    const long = "x".repeat(300)

    expect(estimateTokens(long)).toBe(101)
    expect(batchTexts(["a", long, "b"], 10, 50)).toEqual([["a"], [long], ["b"]])
  })

  it("has no batch for no texts", () => {
    expect(batchTexts([], 10, 10)).toEqual([])
  })
})
