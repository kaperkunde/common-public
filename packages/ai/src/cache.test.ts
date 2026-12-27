import type { ModelMessage, SystemModelMessage } from "ai"
import { describe, expect, it } from "vitest"

import {
  CACHE_MARK,
  MAX_CACHE_MARKS,
  markCachePrefix,
  wholeInstructions,
} from "./cache"

const messages: ModelMessage[] = [
  { role: "user", content: "world" },
  { role: "user", content: "turn" },
]

describe("wholeInstructions", () => {
  it("puts shared instructions first", () => {
    expect(wholeInstructions("own", "shared")).toBe("shared\n\nown")
    expect(wholeInstructions("own")).toBe("own")
  })
})

describe("markCachePrefix", () => {
  it("leaves the prompt unmarked off Anthropic", () => {
    const out = markCachePrefix("openai-compatible", "own", messages, {
      shared: "s",
      conversation: true,
    })
    expect(out.instructions).toBe("s\n\nown")
    expect(out.messages).toBe(messages)
    expect(out.providerOptions).toBeUndefined()
    expect(markCachePrefix(undefined, "own", messages).instructions).toBe("own")
  })

  it("marks the instructions and the first message on Anthropic", () => {
    const out = markCachePrefix("anthropic", "own", messages)
    expect(out.instructions).toEqual({
      role: "system",
      content: "own",
      providerOptions: CACHE_MARK,
    })
    expect(out.messages[0]?.providerOptions).toEqual(CACHE_MARK)
    expect(out.messages[1]).toBe(messages[1])
    expect(out.providerOptions).toBeUndefined()
  })

  it("gives shared instructions a block and a mark of their own", () => {
    const out = markCachePrefix("anthropic", "own", messages, { shared: "s" })
    expect(out.instructions).toEqual([
      { role: "system", content: "s", providerOptions: CACHE_MARK },
      { role: "system", content: "own", providerOptions: CACHE_MARK },
    ])
  })

  it("adds the automatic mark to a conversation, keeping the call's own options", () => {
    const out = markCachePrefix("anthropic", "own", messages, {
      conversation: true,
      providerOptions: { anthropic: { disableParallelToolUse: true } },
    })
    expect(out.providerOptions).toEqual({
      anthropic: { disableParallelToolUse: true, ...CACHE_MARK.anthropic },
    })
  })

  it("copes with no messages", () => {
    expect(markCachePrefix("anthropic", "own", []).messages).toEqual([])
  })
})

describe("an explicit plan", () => {
  const blocks = ["Rules.", "The place.", "The sheet."]
  const thread: ModelMessage[] = [
    { role: "user", content: "Opening." },
    { role: "assistant", content: "One." },
    { role: "user", content: "Two." },
  ]

  it("sets exactly four marks at the named places", () => {
    const out = markCachePrefix("anthropic", blocks, thread, {
      plan: { system: [0, 1], messages: [0], end: true },
    })
    const system = out.instructions as SystemModelMessage[]
    expect(system.map((one) => one.content)).toEqual(blocks)
    expect(system.map((one) => one.providerOptions)).toEqual([
      CACHE_MARK,
      CACHE_MARK,
      undefined,
    ])
    expect(out.messages.map((one) => Boolean(one.providerOptions))).toEqual([
      true,
      false,
      false,
    ])
    expect(out.providerOptions).toEqual(CACHE_MARK)
    expect(MAX_CACHE_MARKS).toBe(4)
  })

  it("sets none for none, and joins the blocks", () => {
    const out = markCachePrefix("anthropic", blocks, thread, {
      plan: "none",
      conversation: true,
    })
    expect(out.instructions).toBe("Rules.\n\nThe place.\n\nThe sheet.")
    expect(out.messages).toEqual(thread)
    expect(out.providerOptions).toBeUndefined()
  })

  it("keeps the call's own options beside the end mark", () => {
    const out = markCachePrefix("anthropic", blocks, thread, {
      plan: { system: [], messages: [], end: true },
      providerOptions: { anthropic: { disableParallelToolUse: true } },
    })
    expect(out.providerOptions).toEqual({
      anthropic: {
        disableParallelToolUse: true,
        cacheControl: { type: "ephemeral" },
      },
    })
  })

  it("counts the shared instructions as block 0", () => {
    const out = markCachePrefix("anthropic", ["own"], thread, {
      shared: "shared",
      plan: { system: [0], messages: [], end: false },
    })
    expect(out.instructions).toEqual([
      { role: "system", content: "shared", providerOptions: CACHE_MARK },
      { role: "system", content: "own" },
    ])
  })

  it("refuses more than four marks and marks outside the prompt", () => {
    expect(() =>
      markCachePrefix("anthropic", blocks, thread, {
        plan: { system: [0, 1, 2], messages: [0], end: true },
      }),
    ).toThrow(/allows 4/)
    expect(() =>
      markCachePrefix("anthropic", blocks, thread, {
        plan: { system: [5], messages: [], end: false },
      }),
    ).toThrow(/not in the prompt/)
  })

  it("marks nothing for a provider that takes no mark", () => {
    const out = markCachePrefix("openai-compatible", blocks, thread, {
      plan: { system: [0], messages: [0], end: true },
    })
    expect(out.instructions).toBe("Rules.\n\nThe place.\n\nThe sheet.")
    expect(out.messages).toEqual(thread)
  })

  it("is the default marks when there is no plan", () => {
    const out = markCachePrefix("anthropic", "Be.", thread)
    expect(out.messages[0]?.providerOptions).toEqual(CACHE_MARK)
    expect(out.providerOptions).toBeUndefined()
  })
})

describe("the cache time", () => {
  const plan = { system: [0], messages: [0], end: true } as const
  const asked = (ttl?: "5m" | "1h") =>
    markCachePrefix(
      "anthropic",
      ["rules"],
      [{ role: "user", content: "sheet" }],
      { plan, ttl },
    )

  it("marks with the hour on every mark when asked, and sends none for five minutes", () => {
    const hour = asked("1h")
    const one = {
      anthropic: { cacheControl: { type: "ephemeral", ttl: "1h" } },
    }
    expect(
      (hour.instructions as { providerOptions: unknown }[])[0],
    ).toMatchObject({ providerOptions: one })
    expect(hour.messages[0]?.providerOptions).toEqual(one)
    expect(hour.providerOptions).toEqual(one)
    expect(JSON.stringify(asked("5m"))).not.toContain("ttl")
    expect(JSON.stringify(asked())).not.toContain("ttl")
  })

  it("sends the time in the default layout too, and nothing where no mark is taken", () => {
    const own = markCachePrefix(
      "anthropic",
      "rules",
      [{ role: "user", content: "x" }],
      { ttl: "1h", conversation: true },
    )
    expect(JSON.stringify(own)).toContain('"ttl":"1h"')
    expect(
      JSON.stringify(
        markCachePrefix("openai-compatible", "rules", [], { ttl: "1h", plan }),
      ),
    ).not.toContain("ttl")
  })
})
