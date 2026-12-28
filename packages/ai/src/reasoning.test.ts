import type { ModelMessage } from "ai"
import { describe, expect, it } from "vitest"

import { withoutReasoning } from "./reasoning"

const messages: ModelMessage[] = [
  { role: "user", content: "Go." },
  {
    role: "assistant",
    content: [
      { type: "reasoning", text: "Hm." },
      { type: "text", text: "Yes." },
    ],
  },
  { role: "assistant", content: [{ type: "reasoning", text: "Only this." }] },
  { role: "assistant", content: "Plain." },
]

describe("withoutReasoning", () => {
  it("drops the reasoning, and a message left empty", () => {
    expect(withoutReasoning(messages)).toEqual([
      messages[0],
      { role: "assistant", content: [{ type: "text", text: "Yes." }] },
      messages[3],
    ])
    expect(withoutReasoning(messages, { emptied: "drop" })).toHaveLength(3)
  })

  it("keeps a message left empty with one empty text part when asked", () => {
    const out = withoutReasoning(messages, { emptied: "keep" })
    expect(out).toHaveLength(4)
    expect(out[2]).toEqual({
      role: "assistant",
      content: [{ type: "text", text: "" }],
    })
  })

  it("leaves a message with no reasoning as it is", () => {
    const one: ModelMessage[] = [
      { role: "assistant", content: [{ type: "text", text: "a" }] },
    ]
    expect(withoutReasoning(one)[0]).toBe(one[0])
  })
})
