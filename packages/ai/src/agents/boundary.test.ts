import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const dir = import.meta.dirname
const files = readdirSync(dir).filter((f) => f.endsWith(".ts"))
const source = (f: string) => readFileSync(join(dir, f), "utf8")
const isTest = (f: string) => f.endsWith(".test.ts")

const importLines = (text: string) =>
  text
    .split("\n")
    .filter(
      (l) =>
        /^\s*(import|export)\b.*\bfrom\s+["']/.test(l) ||
        /^\s*import\s+["']/.test(l),
    )
const specifier = (line: string) =>
  /["']([^"']+)["']\s*$/.exec(line.trim().replace(/;$/, ""))?.[1] ?? ""

describe("the module's boundary", () => {
  it("imports only its own files, zod, node: built-ins and types from @kaperkunde/mcp", () => {
    const bad: string[] = []
    for (const f of files.filter((f) => !isTest(f))) {
      // Multi-line imports end their `from` on a later line, so read statements, not lines.
      const statements =
        source(f).match(
          /(^|\n)\s*(import|export)[^;]*?from\s+["'][^"']+["']/g,
        ) ?? []
      for (const s of statements) {
        const from = /from\s+["']([^"']+)["']/.exec(s)?.[1] ?? ""
        const ok =
          from.startsWith("./") ||
          from.startsWith("node:") ||
          from === "zod" ||
          (from.startsWith("@kaperkunde/mcp") &&
            /\b(import|export)\s+type\b/.test(s))
        if (!ok) bad.push(`${f}: ${from}`)
      }
      for (const line of importLines(source(f))) {
        const from = specifier(line)
        if (
          from &&
          !(
            from.startsWith("./") ||
            from.startsWith("node:") ||
            from === "zod" ||
            from.startsWith("@kaperkunde/mcp")
          )
        ) {
          bad.push(`${f}: ${from}`)
        }
      }
    }
    expect(bad).toEqual([])
  })

  it("its tests import only the module, vitest and node: built-ins", () => {
    const bad: string[] = []
    for (const f of files.filter(isTest)) {
      for (const line of importLines(source(f))) {
        const from = specifier(line)
        if (!(
          from.startsWith("./") ||
          from.startsWith("node:") ||
          from === "vitest"
        )) {
          bad.push(`${f}: ${from}`)
        }
      }
    }
    expect(bad).toEqual([])
  })

  it("the store can append, fold and start an epoch, and cannot cut, rewind, reset or delete", () => {
    const types = source("types.ts")
    const block =
      /export type StorePort = \{([\s\S]*?)\n\}/.exec(types)?.[1] ?? ""
    const methods = [...block.matchAll(/^\s{2}(\w+)\(/gm)].map((m) => m[1])
    expect(methods.sort()).toEqual(
      [
        "append",
        "claim",
        "fold",
        "load",
        "newEpoch",
        "release",
        "setFed",
        "setTokens",
      ].sort(),
    )
  })

  it("no file here declares anything named like cut, rewind, reset, rebuild or delete", () => {
    const forbidden =
      /(^|[^\w.])(cut|rewind|reset|rebuild|delete|truncate|rollback)\w*\s*(\(|:|=)/gim
    for (const f of files.filter((f) => !isTest(f) && f !== "testkit.ts")) {
      const withoutComments = source(f)
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|\s)\/\/.*$/gm, "")
      expect([f, withoutComments.match(forbidden)]).toEqual([f, null])
    }
  })
})
