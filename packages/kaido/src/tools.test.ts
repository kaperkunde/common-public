import { serveTool, type Tool } from "@kaperkunde/mcp"
import { catalogueProblems, USE_THIS_WHEN } from "@kaperkunde/mcp/testing"
import { resetRateLimits } from "@kaperkunde/security"
import type { ServerContext } from "@modelcontextprotocol/server"
import { beforeEach, describe, expect, it } from "vitest"

import { reportProblemTool as aiTool } from "./ai"
import { createKaido } from "./client"
import { reportProblemTool as mcpTool } from "./mcp"
import { createFakeKaido } from "./testing"

const setup = () => {
  const fake = createFakeKaido({ anonymous: true })
  const kaido = createKaido({
    url: fake.url,
    key: fake.key,
    fetch: fake.fetch,
    tries: 1,
    log: () => {},
  })
  return { fake, kaido }
}

beforeEach(() => resetRateLimits())

describe("the MCP tool", () => {
  type Caller = { id: string; name: string }
  const make = () => {
    const { fake, kaido } = setup()
    const tool = mcpTool<Caller>({
      kaido,
      agent: "mcp",
      limit: { max: 1, windowMs: 1000 },
      caller: (app) => app.id,
      context: (app) => ({ hide: () => [app.name] }),
    })
    return { fake, tool }
  }
  const call = (tool: Tool<Caller>, args: unknown, id = "u1") =>
    serveTool(
      tool,
      args as Record<string, unknown>,
      {
        mcpReq: { signal: new AbortController().signal },
      } as unknown as ServerContext,
      { app: { id, name: "Anna" } },
    )

  it("fits a catalogue", () => {
    expect(
      catalogueProblems([make().tool as Tool], {
        descriptionStarts: USE_THIS_WHEN,
      }),
    ).toEqual([])
  })

  it("files for its caller, within the limit of each", async () => {
    const { fake, tool } = make()
    const result = await call(tool, { text: "Anna's list is empty" })
    expect(result.isError).toBeFalsy()
    expect(fake.reports).toEqual([
      {
        reporter: "agent:mcp:u1",
        text: "[hidden]'s list is empty",
        metadata: { source: "agent", agent: "mcp" },
      },
    ])
    expect((await call(tool, { text: "again" })).isError).toBe(true)
    expect((await call(tool, { text: "x" }, "u2")).isError).toBeFalsy()
    expect(fake.reports).toHaveLength(2)
  })

  it("refuses arguments that do not fit", async () => {
    const { fake, tool } = make()
    expect((await call(tool, { text: "" })).isError).toBe(true)
    expect((await call(tool, { text: "x", to: "y" })).isError).toBe(true)
    expect(fake.requests).toHaveLength(0)
  })
})

describe("the AI tool", () => {
  const run = (
    options: Partial<Parameters<typeof aiTool>[0]> & {
      kaido: Parameters<typeof aiTool>[0]["kaido"]
    },
    text = "It fails",
  ) =>
    aiTool({ agent: "helper", caller: "team1", ...options }).execute!(
      { text },
      {
        toolCallId: "t1",
        messages: [],
      } as never,
    )

  it("files with the model and the app's context", async () => {
    const { fake, kaido } = setup()
    expect(
      await run({ kaido, model: "m1", metadata: { team: "team1" } }),
    ).toEqual({ ok: true })
    expect(fake.reports[0]).toEqual({
      reporter: "agent:helper:team1",
      text: "It fails",
      metadata: {
        source: "agent",
        agent: "helper",
        model: "m1",
        team: "team1",
      },
    })
  })

  it("answers in words when Kaido fails, and does not count that", async () => {
    const { fake, kaido } = setup()
    const limit = { max: 1, windowMs: 1000 }
    fake.answerNext({ status: 500 })
    expect(await run({ kaido, limit })).toMatchObject({ ok: false })
    expect(await run({ kaido, limit })).toEqual({ ok: true })
    expect(await run({ kaido, limit })).toMatchObject({ ok: false })
    expect(fake.reports).toHaveLength(1)
  })
})
