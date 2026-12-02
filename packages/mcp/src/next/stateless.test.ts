import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client"
import { McpServer } from "@modelcontextprotocol/server"
import { describe, expect, it } from "vitest"
import { defineTool, registerTools, ok } from "../index"
import { z } from "zod"
import { statelessMcp } from "./stateless"

const hello = defineTool({
  name: "hello",
  title: "Hello",
  description: "Use this when testing.",
  input: z.object({ who: z.string().describe("Who.") }),
  output: z.object({ greeting: z.string().describe("The greeting.") }),
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  run: async ({ who }) => ok({ greeting: `hello ${who}` }),
})

const handler = statelessMcp<null>({
  serverFor: () => {
    const server = new McpServer({ name: "t", version: "1" })
    registerTools(server, [hello])
    return server
  },
})

const post = (body: unknown, headers: Record<string, string> = {}) =>
  handler(
    new Request("http://x/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify(body),
    }),
    null,
  )

describe("statelessMcp", () => {
  it("answers a non-POST with 405", async () => {
    const res = await handler(new Request("http://x/mcp"), null)
    expect(res.status).toBe(405)
    expect(res.headers.get("allow")).toBe("POST")
  })

  it("serves the 2025 era: initialize, tools/list, tools/call", async () => {
    const init = await post({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "c", version: "1" },
      },
    })
    expect(init.status).toBe(200)
    const list = await (
      await post({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })
    ).json()
    expect(list.result.tools[0].name).toBe("hello")
    const call = await (
      await post({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "hello", arguments: { who: "x" } },
      })
    ).json()
    expect(call.result.structuredContent).toEqual({ greeting: "hello x" })
  })

  it.each([
    ["2025", undefined],
    ["2026-07-28", { versionNegotiation: { mode: { pin: "2026-07-28" } } }],
  ] as const)("serves the SDK's own client, era %s", async (era, options) => {
    const client = new Client({ name: "c", version: "1" }, options as never)
    const transport = new StreamableHTTPClientTransport(
      new URL("http://x/mcp"),
      {
        fetch: (input, init) =>
          handler(new Request(input as string, init), null),
      },
    )
    await client.connect(transport)
    expect(client.getProtocolEra()).toBe(era === "2025" ? "legacy" : "modern")
    const tools = await client.listTools()
    expect(tools.tools.map((t) => t.name)).toEqual(["hello"])
    const result = await client.callTool({
      name: "hello",
      arguments: { who: "y" },
    })
    expect(result.structuredContent).toEqual({ greeting: "hello y" })
    await client.close()
  })
})
