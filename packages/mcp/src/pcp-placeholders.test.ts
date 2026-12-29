import { describe, expect, it } from "vitest"

import {
  holdsPcpPlaceholder,
  isKeptResultHandle,
  isSecretHandle,
  KEPT_RESULT_PLACEHOLDER,
  keptText,
  secretPlaceholder,
  secretText,
} from "./pcp-placeholders"
import { validate } from "./validate"

describe("PCP's placeholders", () => {
  it("are written as PCP shows them", () => {
    expect(keptText("body.token")).toBe("[kept: body.token]")
    expect(secretText("Bank password")).toBe("[secret: Bank password]")
  })

  it("take only their own keys as objects", () => {
    expect(isKeptResultHandle({ $result: "r1" })).toBe(true)
    expect(isKeptResultHandle({ $result: "r1", as: "base64" })).toBe(true)
    expect(isSecretHandle({ $secret: "Bank" })).toBe(true)
    expect(isSecretHandle({ $secret: "Bank", part: "username" })).toBe(true)

    for (const value of [
      { $result: "" },
      { $result: "x".repeat(65) },
      { $result: 1 },
      { $result: "r1", as: "hex" },
      { $result: "r1", name: "a.pdf" },
      ["$result"],
      null,
    ]) {
      expect(isKeptResultHandle(value)).toBe(false)
    }

    for (const value of [
      { $secret: "" },
      { $secret: "x".repeat(201) },
      { $secret: "Bank", part: "note" },
      { $secret: "Bank", as: "text" },
      "$secret",
    ]) {
      expect(isSecretHandle(value)).toBe(false)
    }
  })

  it("stand for a string in validate, a secret only where let in", () => {
    const schema = {
      type: "object",
      properties: { text: { type: "string" }, other: { type: "string" } },
    }
    const placeholders = [
      KEPT_RESULT_PLACEHOLDER,
      secretPlaceholder((pointer) => pointer === "/text"),
    ]

    expect(
      validate(
        schema,
        { text: { $secret: "Bank" }, other: { $result: "r1" } },
        { placeholders },
      ),
    ).toEqual([])
    expect(
      validate(schema, { other: { $secret: "Bank" } }, { placeholders }),
    ).toHaveLength(1)
  })
})

describe("holdsPcpPlaceholder", () => {
  it.each([
    ["a kept result", { $result: "r1" }],
    ["a kept result as base64", { a: [{ $result: "r1", as: "base64" }] }],
    ["a named file", { files: [{ $result: "r1", name: "a", type: "b/c" }] }],
    [
      "a handle as an answer has it",
      {
        file: {
          $result: "r1",
          type: "image/png",
          size: 3,
          readableUntil: "2026-01-01T00:00:00.000Z",
        },
      },
    ],
    ["a secret", { a: { b: { $secret: "Bank" } } }],
    ["a login name", { a: { $secret: "Bank", part: "username" } }],
    ["kept text", { pages: [{ text: ["a", `the ${keptText("r1")} key`] }] }],
    ["secret text", secretText("Bank password")],
    ["kept text in a key", { a: { [`x ${keptText("a.b")}`]: 1 } }],
    ["secret text in a key", { [secretText("Bank")]: null }],
  ])("finds %s", (_, value) => {
    expect(holdsPcpPlaceholder(value)).toBe(true)
  })

  it.each([
    ["words", "The secret result was kept: see [notes], [secret] and [kept]"],
    ["near misses", ["[kept:abc]", "[kept: ]", "[Kept: a]", "[secret: a\nb]"]],
    [
      "other brackets",
      { "[result r1]": "[x](https://example.com) {{secret}}" },
    ],
    ["the bare keys as text", ["$result", '{"$secret": "Bank"}']],
    ["an object of its own", { $result: "ok", count: 3 }],
    ["an id that is none", { $result: 4, $secret: null }],
    ["plain values", [null, true, 1, "", {}, []]],
    ["nothing", undefined],
  ])("passes %s", (_, value) => {
    expect(holdsPcpPlaceholder(value)).toBe(false)
  })

  it("looks at any depth and through any number of values", () => {
    let deep: unknown = keptText("r1")

    for (let level = 0; level < 100_000; level++) {
      deep = level % 2 ? { a: deep } : [deep]
    }

    expect(holdsPcpPlaceholder(deep)).toBe(true)
    expect(
      holdsPcpPlaceholder([
        { $secret: "Bank" },
        ...Array.from({ length: 300_000 }, () => 0),
      ]),
    ).toBe(true)
  })
})
