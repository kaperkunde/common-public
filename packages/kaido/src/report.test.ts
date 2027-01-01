import { describe, expect, it } from "vitest"
import { z } from "zod"

import {
  agentReport,
  emailOf,
  pagePath,
  personId,
  personReport,
  serverReport,
} from "./report"

const account = {
  kind: "account",
  id: "u1",
  email: "sam@example.org",
  emailConfirmed: true,
} as const

describe("personReport", () => {
  it("marks a confirmed account address trusted, and nothing else", () => {
    expect(personReport({ person: account, text: "It fails" })).toEqual({
      reporter: "user:u1",
      text: "It fails",
      email: "sam@example.org",
      emailTrusted: true,
      metadata: { source: "person" },
    })
    expect(
      personReport({
        person: { ...account, emailConfirmed: false },
        text: "x",
      }).emailTrusted,
    ).toBe(false)
    const visitor = {
      kind: "visitor",
      id: "u1",
      email: "sam@example.org",
      emailConfirmed: true,
    } as const
    const report = personReport({ person: visitor, text: "x" })
    expect(report).toMatchObject({
      reporter: "visitor:u1",
      email: "sam@example.org",
      emailTrusted: false,
    })
  })

  it("leaves out an address Kaido would refuse the report for", () => {
    const report = personReport({
      person: { ...account, email: "sam@localhost" },
      text: "x",
    })
    expect(report).not.toHaveProperty("email")
    expect(report).not.toHaveProperty("emailTrusted")
  })

  it("redacts the text and the metadata, and keeps the page's path only", () => {
    const report = personReport({
      person: account,
      text: "Anna (anna@example.org) cannot log in",
      page: "https://app.example/board/Anna?code=1",
      metadata: { last: "/x?token=abc", version: 3, none: undefined },
      hide: ["Anna"],
    })
    expect(report.text).toBe("[hidden] ([address]) cannot log in")
    expect(report.metadata).toEqual({
      source: "person",
      page: "/board/[hidden]",
      last: "/x?[removed]",
      version: 3,
    })
  })

  it("keeps to Kaido's sizes, and its own metadata first", () => {
    const report = personReport({
      person: account,
      text: "x".repeat(10_001),
      metadata: {
        source: "agent",
        ...Object.fromEntries(
          Array.from({ length: 30 }, (_, i) => [`k${i}`, "v".repeat(600)]),
        ),
      },
    })
    expect(report.text).toHaveLength(10_000)
    expect(Object.keys(report.metadata!)).toHaveLength(20)
    expect(report.metadata!.source).toBe("person")
    expect(report.metadata!.k0).toHaveLength(500)
  })
})

describe("personId", () => {
  it("never holds an address, and is never too long", () => {
    for (const id of ["sam@example.org", "192.0.2.1", "x".repeat(300)]) {
      const hashed = personId({ kind: "visitor", id })
      expect(hashed).toMatch(/^visitor:[0-9a-f]{32}$/)
      expect(personId({ kind: "visitor", id })).toBe(hashed)
    }
  })
})

describe("agentReport and serverReport", () => {
  it("are anonymous and tell callers apart", () => {
    expect(
      agentReport({ agent: "helper", caller: "u1", model: "m", text: "x" }),
    ).toEqual({
      reporter: "agent:helper:u1",
      text: "x",
      metadata: { source: "agent", agent: "helper", model: "m" },
    })
    expect(
      serverReport({ problem: "mail-refused", text: "sam@example.org" }),
    ).toEqual({
      reporter: "server:app",
      text: "[address]",
      metadata: { source: "server", problem: "mail-refused" },
    })
  })
})

describe("emailOf", () => {
  // Kaido checks with zod: what passes here and not there loses the report.
  it.each([
    "sam@example.org",
    "o'neil+tag@mail.example.co",
    "a..b@example.org",
    ".a@example.org",
    "a.@example.org",
    "zoë@example.org",
    "a@localhost",
    "a@b.c1",
    "a b@example.org",
    "",
  ])("agrees with zod on %j", (email) => {
    expect(emailOf(email) !== undefined).toBe(
      z.email().safeParse(email).success,
    )
  })
})

describe("pagePath", () => {
  it("takes a path and nothing else", () => {
    expect(pagePath("/a/b?c=1#d")).toBe("/a/b")
    expect(pagePath("https://x.example/a#d")).toBe("/a")
    for (const page of ["//evil.example/a", "javascript:x", "a/b", 3, null])
      expect(pagePath(page)).toBeUndefined()
  })
})

describe("logs", () => {
  const MIB = 1024 * 1024
  const logsOf = (logs: { name: string; text: string }[], hide?: string[]) =>
    serverReport({ problem: "p", text: "x", logs, hide }).logs

  it("go along redacted, with every kind of report", () => {
    const input = {
      text: "x",
      logs: [{ name: "Anna.log", text: "Anna: sam@example.org\n" }],
      hide: ["Anna"],
    }
    const logs = [{ name: "[hidden].log", text: "[hidden]: [address]" }]
    expect(personReport({ ...input, person: account }).logs).toEqual(logs)
    expect(agentReport({ ...input, agent: "a" }).logs).toEqual(logs)
    expect(serverReport({ ...input, problem: "p" }).logs).toEqual(logs)
  })

  it("leave the field out when there is none", () => {
    for (const logs of [[], [{ name: "a", text: " \n" }]])
      expect(
        serverReport({ problem: "p", text: "x", logs }),
      ).not.toHaveProperty("logs")
  })

  it("keep to Kaido's number and names", () => {
    const logs = logsOf([
      { name: "empty", text: "" },
      { name: " ", text: "x" },
      { name: "n".repeat(200), text: "x" },
      ...Array.from({ length: 5 }, (_, i) => ({ name: `${i}`, text: "x" })),
    ])!
    expect(logs.map(({ name }) => name)).toEqual([
      "log",
      "n".repeat(100),
      "0",
      "1",
      "2",
    ])
  })

  it("share 1 MiB: small ones whole, the ends of the large ones", () => {
    const large = `${"é\n".repeat(MIB / 2)}end`
    const logs = logsOf([
      { name: "a", text: large },
      { name: "b", text: "small" },
      { name: "c", text: large },
    ])!
    const sizes = logs.map(({ text }) => Buffer.byteLength(text))
    expect(sizes[1]).toBe(5)
    expect(sizes[0]! + sizes[1]! + sizes[2]!).toBeLessThanOrEqual(MIB)
    expect(Math.min(sizes[0]!, sizes[2]!)).toBeGreaterThan(MIB / 2 - 10)
    expect(logs[0]!.text.endsWith("end")).toBe(true)
  })
})
