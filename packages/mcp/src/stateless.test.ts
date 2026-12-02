import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { describe, expect, it } from "vitest"

// `@kaperkunde/mcp/stateless` must load with @kaperkunde/auth and jose absent: no module it
// reaches, through relative imports, may import either.
const closure = (file: string, seen = new Set<string>()): Set<string> => {
  if (seen.has(file)) return seen
  seen.add(file)
  const text = readFileSync(file, "utf8")
  for (const [, spec] of text.matchAll(/from\s+"(\.[^"]+)"/g)) {
    const base = resolve(dirname(file), spec!)
    closure(
      [`${base}.ts`, `${base}/index.ts`].find((f) => {
        try {
          readFileSync(f)
          return true
        } catch {
          return false
        }
      })!,
      seen,
    )
  }
  return seen
}

describe("the stateless entry", () => {
  it("never reaches @kaperkunde/auth or jose", () => {
    const files = closure(resolve(__dirname, "stateless.ts"))
    for (const file of files)
      expect(readFileSync(file, "utf8"), file).not.toMatch(
        /from\s+"(@kaperkunde\/auth|jose)/,
      )
    expect(files.size).toBeGreaterThan(1)
  })
})
