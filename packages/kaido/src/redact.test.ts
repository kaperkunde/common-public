import { describe, expect, it } from "vitest"

import { clip, redact } from "./redact"

describe("redact", () => {
  it.each([
    ["Mail sam.o'neil+x@mail.example.org now", "Mail [address] now"],
    ["to=sam%40example.org", "to=[address]"],
    ["café: zoë@exämple.org.", "café: [address]."],
    ["ECONNREFUSED 10.0.0.3:5432", "ECONNREFUSED [address]:5432"],
    ["from 2001:db8::1 today", "from [address] today"],
  ])("takes addresses out: %s", (text, expected) => {
    expect(redact(text)).toBe(expected)
  })

  it.each([
    ["Authorization: Bearer abcdefgh12345678", "abcdefgh12345678"],
    ["jwt eyJhbGciOiJI.eyJzdWIiOiIx.c2lnbmF0dXJl", "c2lnbmF0dXJl"],
    ["key sk-proj-4f9a8b7c6d5e4f3a2b1c", "4f9a8b7c6d5e4f3a2b1c"],
    ["key kd_live_a1B2c3D4e5F6g7H8", "a1B2c3D4e5F6g7H8"],
    ["ghp_16C7e42F292c6912E7710c838347Ae178B4a", "16C7e42F"],
    ["AKIAIOSFODNN7EXAMPLE", "IOSFODNN7"],
    ["DB_PASSWORD=hunter", "hunter"],
    ['{"accessToken":"abcdef"}', "abcdef"],
    ["my password is: correcthorse", "correcthorse"],
    ["api_key: 9f8e7d6c5b", "9f8e7d6c5b"],
    ["postgres://app:s3cret@db.example.org/x", "s3cret"],
    [
      "-----BEGIN RSA PRIVATE KEY-----\nMIIEow\nIBAAK\n-----END RSA PRIVATE KEY-----",
      "MIIEow",
    ],
    ["-----BEGIN PRIVATE KEY-----\nMIIEow cut off", "MIIEow"],
  ])("takes secrets out: %s", (text, secret) => {
    const out = redact(text)
    expect(out).not.toContain(secret)
    expect(out).toContain("[secret]")
  })

  it.each([
    ["see https://a.example/b?code=12#x.", "see https://a.example/b?[removed]"],
    [
      "https://a.example/b#access=1 fails",
      "https://a.example/b#[removed] fails",
    ],
    ["GET /reset?token=abc 500", "GET /reset?[removed] 500"],
  ])("takes query strings out: %s", (text, expected) => {
    expect(redact(text)).toBe(expected)
  })

  it("leaves plain words, versions, times and code alone", () => {
    const text = [
      "Why does it fail at 12:34:56? Is https://a.example/b down?",
      "react@19.3.1 with std::vector and abc::def, error: invalid token: expired",
      "A basic understanding of the bearer of bad news, sk-learn-extension",
    ].join("\n")
    expect(redact(text)).toBe(text)
  })

  it("hides the app's words whole, in any case, the longest first", () => {
    expect(
      redact("ANNA said: see you at  the barn! Annabel did not. (Anna K.)", [
        "Anna",
        "anna k.",
        "see you at the barn",
        "x",
        "",
      ]),
    ).toBe("[hidden] said: [hidden]! Annabel did not. ([hidden])")
  })

  it("hides a line that holds an address, and an address holding a name", () => {
    expect(
      redact("He wrote: mail sam@example.org please. sam", [
        "mail sam@example.org please",
        "Sam",
      ]),
    ).toBe("He wrote: [hidden]. [hidden]")
  })

  it("takes a word with pattern characters as it is", () => {
    expect(redact("C++ (a|b)* rocks", ["(a|b)*", "C++"])).toBe(
      "[hidden] [hidden] rocks",
    )
  })

  it("drops control characters and half pairs", () => {
    expect(redact("a\u0000b\u0007\r\nc\ud800\t")).toBe("ab\nc\ufffd")
    expect(clip("ab😀", 3)).toBe("ab")
  })

  it("stays quick on hostile text", () => {
    const start = performance.now()
    for (const part of [
      "a",
      "a-",
      "http://",
      "a.",
      "1:",
      "token",
      "?a",
      "a@",
      "%40",
      "Bearer ",
      "-----BEGIN PRIVATE KEY",
      "password ",
      "sk-a",
      "eyJaaaaa.",
    ])
      redact(part.repeat(100_000), ["aa", "a a"])
    expect(performance.now() - start).toBeLessThan(15_000)
  }, 30_000)
})
