import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { createConfig, lintFromString } from "@redocly/openapi-core"
import { format, resolveConfig } from "prettier"
import { describe, expect, it } from "vitest"
import { parse, stringify } from "yaml"

import { OPERATIONS } from "../capabilities"
import { sessionTools } from "../mcp/tools"
import { openapiDocument, specBackend } from "./openapi"
import { withTables } from "./table"

/**
 * The package's documents are made from the code: openapi.yaml from
 * openapiDocument(), the spec's provider table from PROVIDERS. These tests
 * fail when either is out of date; `pnpm spec` (UPDATE_SPEC=1) writes them.
 */

const ROOT = join(import.meta.dirname, "..", "..")
const OPENAPI = join(ROOT, "openapi.yaml")
const SPEC = join(ROOT, "docs", "agent-sessions.md")
const UPDATE = process.env.UPDATE_SPEC === "1"

const HEADER =
  "# Made by openapiDocument() in src/spec/openapi.ts: run `pnpm spec`, never edit by hand.\n"

/** Text as the repository's Prettier leaves it. */
async function formatted(text: string, file: string): Promise<string> {
  return format(text, { ...(await resolveConfig(file)), filepath: file })
}

function yamlOf(): Promise<string> {
  return formatted(
    HEADER + stringify(openapiDocument(), { lineWidth: 0 }),
    OPENAPI,
  )
}

describe("openapi.yaml", () => {
  it("is the document the code makes", async () => {
    const made = await yamlOf()
    if (UPDATE) writeFileSync(OPENAPI, made)
    expect(readFileSync(OPENAPI, "utf8")).toBe(made)
  })

  it("passes Redocly's recommended rules", async () => {
    const config = await createConfig({
      extends: ["recommended-strict"],
      rules: {
        // Every operation answers its errors through shared responses.
        "operation-4xx-response": "error",
        "info-license-strict": "error",
        "no-server-example.com": "error",
        // "/" is where the provider serves it, wherever that is.
        "no-server-trailing-slash": "off",
      },
    })
    const problems = await lintFromString({
      source: readFileSync(OPENAPI, "utf8"),
      absoluteRef: OPENAPI,
      config,
    })
    expect(
      problems.map(
        (p) => `${p.ruleId}: ${p.message} at ${p.location[0]?.pointer}`,
      ),
    ).toEqual([])
  })

  it("has every operation, as its MCP tool: arguments in, answer out", () => {
    const doc = parse(readFileSync(OPENAPI, "utf8"))
    const tools = sessionTools(specBackend())
    for (const op of OPERATIONS) {
      const at = doc.paths[op.http.path]?.[op.http.method]
      expect(at, `${op.http.method} ${op.http.path}`).toBeDefined()
      expect(at.operationId).toBe(op.tool)
      const tool = tools.find((t) => t.name === op.tool)!
      const args = Object.keys(tool.inputSchema().properties ?? {}).sort()
      const given = [
        ...(at.parameters ?? []).map((p: { name: string }) => p.name),
        ...Object.keys(
          at.requestBody?.content["application/json"].schema.properties ?? {},
        ),
      ].sort()
      expect(given, op.tool).toEqual(args)
      expect(
        Object.keys(
          at.responses["200"].content["application/json"].schema.properties,
        ).sort(),
        op.tool,
      ).toEqual(Object.keys(tool.outputSchema()!.properties as object).sort())
    }
  })
})

describe("the spec", () => {
  it("has the tables OPERATIONS and PROVIDERS make", async () => {
    const made = await formatted(withTables(readFileSync(SPEC, "utf8")), SPEC)
    if (UPDATE) writeFileSync(SPEC, made)
    expect(readFileSync(SPEC, "utf8")).toBe(made)
  })

  it("names every operation and every capability", () => {
    const doc = readFileSync(SPEC, "utf8")
    for (const op of OPERATIONS) {
      expect(doc, op.tool).toContain(`\`${op.tool}\``)
      expect(doc, op.acp).toContain(`\`${op.acp}\``)
    }
  })
})
