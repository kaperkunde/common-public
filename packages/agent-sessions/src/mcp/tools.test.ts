import { Client, InMemoryTransport } from "@modelcontextprotocol/client"
import { catalogueProblems } from "@kaperkunde/mcp/testing"
import { describe, expect, it } from "vitest"

import type { SessionBackend } from "../backend"
import { OPERATIONS } from "../capabilities"
import { coreOf } from "../conformance/contract"
import { fakeHarness } from "../conformance/fake"
import { BackendFailure, NotFound, SignedOut, Unsupported } from "../errors"
import type { SessionLimit } from "../types"
import {
  callSessionTool,
  createSessionsMcpServer,
  SESSION_META_KEYS,
} from "./server"
import { sessionTools } from "./tools"

const code = (r: { _meta?: Record<string, unknown> }) =>
  (r._meta?.[SESSION_META_KEYS.error] as { code: string } | undefined)?.code
const text = (r: { content: unknown[] }) =>
  (r.content[0] as { text: string }).text

describe("sessionTools", () => {
  it("serves every operation for a backend with every capability", () => {
    const names = sessionTools(fakeHarness().backend).map((t) => t.name)
    expect(names).toEqual(OPERATIONS.map((o) => o.tool))
  })

  it("publishes closed, described input schemas", () => {
    const tools = sessionTools(fakeHarness().backend).map((t) => ({
      name: t.name,
      title: t.title,
      description: t.description,
      annotations: t.annotations,
      inputSchema: () => t.inputSchema(),
      outputSchema: () => t.outputSchema(),
    }))
    expect(catalogueProblems(tools)).toEqual([])
  })

  it("says when a limited session is woken, or null", async () => {
    const h = fakeHarness()
    const id = h.addSession()
    const limited = async (limit: SessionLimit) => {
      const tools = sessionTools({
        ...h.backend,
        async get(session) {
          const got = await h.backend.get(session)
          return { ...got, session: { ...got.session, limited: limit } }
        },
      })
      const args = { session_id: id }
      const { session } = (await callSessionTool(tools, "get_session", args))
        .structuredContent as { session: { limited: unknown } }
      return session.limited
    }
    const until = "2030-01-01T10:00:00.000Z"
    const wakes_at = "2030-01-01T10:01:00.000Z"
    expect(await limited({ until, reason: "Limit", wakes_at })).toEqual({
      until,
      reason: "Limit",
      wakes_at,
    })
    expect(await limited({ until, reason: "Limit" })).toEqual({
      until,
      reason: "Limit",
      wakes_at: null,
    })
  })

  it("offers priority, model and connectors only with their capability", () => {
    const props = (b: SessionBackend, tool: string) =>
      Object.keys(
        (sessionTools(b)
          .find((t) => t.name === tool)!
          .inputSchema().properties ?? {}) as object,
      )
    const full = fakeHarness().backend
    const core = coreOf(full)
    expect(props(full, "send_message")).toEqual(
      expect.arrayContaining(["priority", "model"]),
    )
    expect(props(core, "send_message")).not.toContain("priority")
    expect(props(core, "send_message")).not.toContain("model")
    expect(props(full, "start_session")).toEqual(
      expect.arrayContaining(["connectors", "model", "environment_id"]),
    )
  })

  it("preserves omission through the MCP start door only when the backend opts in", async () => {
    const h = fakeHarness()
    const seen: unknown[] = []
    const tools = sessionTools({
      ...h.backend,
      providerDefaultBranch: true,
      start: async (spec) => {
        seen.push(spec.repos[0])
        return h.backend.start(spec)
      },
    })
    const args = { repo: "kaperkunde/pcp", task: "Fix it" }
    await callSessionTool(tools, "start_session", args)
    await callSessionTool(tools, "start_session", { ...args, branch: "main" })
    expect(seen).toEqual([
      { repo: args.repo },
      { repo: args.repo, branch: "main" },
    ])
  })

  it("accepts an argument that asks for nothing without its capability", async () => {
    const h = fakeHarness()
    const tools = sessionTools({
      ...coreOf(h.backend),
      limits: { extra_repos: 0 },
    })
    const start = { repo: "kaperkunde/pcp", task: "Fix it" }
    const plain = await callSessionTool(tools, "start_session", {
      ...start,
      connectors: false,
      minimal: false,
      extra_repos: [],
    })
    expect(plain.isError ?? false).toBe(false)
    for (const asked of [
      { connectors: true },
      { minimal: true },
      { extra_repos: ["kaperkunde/other"] },
    ]) {
      const r = await callSessionTool(tools, "start_session", {
        ...start,
        ...asked,
      })
      expect(r.isError).toBe(true)
    }
  })

  it("hands an environment's repositories only to a backend that takes them", async () => {
    const { backend } = fakeHarness()
    const { list, create } = backend.environments!
    const seen: unknown[] = []
    const make = (takes: boolean, args: Record<string, unknown>) =>
      callSessionTool(
        sessionTools({
          ...backend,
          environments: {
            list,
            ...(takes ? { repos: true as const } : {}),
            create: async (spec) => {
              seen.push(spec.repos)
              return create!(spec)
            },
          },
        }),
        "create_environment",
        { name: "Build", ...args },
      )
    const repos = ["acme/app"]
    expect((await make(true, { repos })).isError ?? false).toBe(false)
    expect((await make(true, {})).isError ?? false).toBe(false)
    expect((await make(false, { repos: [] })).isError ?? false).toBe(false)
    expect((await make(false, {})).isError ?? false).toBe(false)
    expect((await make(false, { repos })).isError).toBe(true)
    expect(seen).toEqual([repos, undefined, undefined, undefined])
  })

  it("hands priority and model to the backend, and the connectors default", async () => {
    const h = fakeHarness()
    const tools = sessionTools(h.backend)
    const id = h.addSession()
    await callSessionTool(tools, "send_message", {
      session_id: id,
      message: "go",
      priority: "later",
      model: "m-2",
      interrupt_first: true,
    })
    expect(h.sent(id)).toEqual([
      { message: "go", priority: "later", model: "m-2" },
    ])
    expect(h.interrupts(id)).toBe(1)
    const started = await callSessionTool(tools, "start_session", {
      repo: "kaperkunde/pcp",
      task: "Fix it",
    })
    expect(started.structuredContent).toMatchObject({ connectors: [] })
    const withPcp = await callSessionTool(tools, "start_session", {
      repo: "kaperkunde/pcp",
      task: "Fix it",
      connectors: true,
      model: "m-2",
    })
    expect(withPcp.structuredContent).toMatchObject({ connectors: ["PCP"] })
  })

  it.each([true, false])(
    "hands minimal to the backend without connectors, whose default is %s",
    async (byDefault) => {
      const h = fakeHarness()
      const tools = sessionTools({
        ...h.backend,
        connectors: { default: byDefault },
      })
      const start = { repo: "kaperkunde/pcp", task: "Fix it" }
      const schema = tools
        .find((t) => t.name === "start_session")!
        .inputSchema() as { properties: Record<string, { default?: unknown }> }
      expect(schema.properties.connectors!.default).toBe(byDefault)
      for (const asked of [{}, { minimal: false }, { minimal: true }])
        await callSessionTool(tools, "start_session", { ...start, ...asked })
      const plain = {
        repos: [{ repo: start.repo, branch: "main" }],
        task: start.task,
        title: start.task,
        connectors: byDefault,
      }
      expect(h.starts()).toEqual([
        plain,
        plain,
        { ...plain, connectors: false, minimal: true },
      ])
      const both = await callSessionTool(tools, "start_session", {
        ...start,
        minimal: true,
        connectors: true,
      })
      expect(both.isError).toBe(true)
      expect(h.starts()).toHaveLength(3)
    },
  )

  it("starts without a repository only when the backend opts in", async () => {
    const h = fakeHarness()
    const required = (b: SessionBackend) =>
      sessionTools(b)
        .find((t) => t.name === "start_session")!
        .inputSchema().required
    expect(required(h.backend)).toEqual(["task"])
    expect(required(coreOf(h.backend))).toEqual(["repo", "task"])
    const task = "Look into it"
    const core = sessionTools(coreOf(h.backend))
    expect(code(await callSessionTool(core, "start_session", { task }))).toBe(
      "invalid_arguments",
    )
    const tools = sessionTools(h.backend)
    for (const more of [{ branch: "main" }, { extra_repos: ["a/b"] }])
      expect(
        code(await callSessionTool(tools, "start_session", { task, ...more })),
      ).toBe("refused")
    expect(h.starts()).toEqual([])
    await callSessionTool(tools, "start_session", { task })
    await callSessionTool(tools, "start_session", { task, repo: "a/b" })
    expect(h.starts().map((s) => s.repos)).toEqual([
      [],
      [{ repo: "a/b", branch: "main" }],
    ])
  })

  it("answers each error with its code, and a fault without its words", async () => {
    const h = fakeHarness()
    const failing = (error: Error): SessionBackend => ({
      ...h.backend,
      status: async () => {
        throw error
      },
    })
    const cases: [Error, string][] = [
      [new NotFound("No such session."), "not_found"],
      [new Unsupported("Cannot.", "btw"), "unsupported"],
      [new SignedOut("Sign in first."), "signed_out"],
      [new Error("secret internals"), "internal"],
    ]
    for (const [error, expected] of cases) {
      const r = await callSessionTool(
        sessionTools(failing(error)),
        "session_status",
        { session_id: "fake-1" },
        { report: () => {} },
      )
      expect(r.isError).toBe(true)
      expect(code(r)).toBe(expected)
      if (expected === "internal") expect(text(r)).not.toMatch(/secret/)
      else expect(text(r)).toBe(error.message)
    }
  })

  it("refuses an answer that leaves a field out", async () => {
    const h = fakeHarness()
    const id = h.addSession()
    const broken: SessionBackend = {
      ...h.backend,
      async get(sid) {
        const { session, waiting } = await h.backend.get(sid)
        const { url: _url, ...rest } = session
        return { session: rest as typeof session, waiting }
      },
    }
    const reported: unknown[] = []
    const r = await callSessionTool(
      sessionTools(broken),
      "get_session",
      { session_id: id },
      { report: (e) => reported.push(e) },
    )
    expect(code(r)).toBe("internal")
    expect(reported).toEqual([
      expect.objectContaining({ kind: "output_mismatch" }),
    ])
  })

  it("adds the backend's own note to a description", () => {
    const start = sessionTools(fakeHarness().backend).find(
      (t) => t.name === "start_session",
    )!
    expect(start.description).toMatch(/The fake starts sessions in memory\.$/)
  })
})

describe("createSessionsMcpServer", () => {
  it("serves the tools to a client", async () => {
    const h = fakeHarness()
    const server = createSessionsMcpServer(coreOf(h.backend))
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
    await server.connect(serverSide)
    const client = new Client({ name: "test", version: "1.0.0" })
    await client.connect(clientSide)
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name)).toEqual([
      "provider_info",
      "list_sessions",
      "get_session",
      "session_status",
      "start_session",
      "send_message",
      "interrupt_session",
    ])
    const info = await client.callTool({ name: "provider_info", arguments: {} })
    expect(info.structuredContent).toMatchObject({
      protocol: "agent-sessions/0",
      capabilities: [],
    })
    await client.close()
  })
})

describe("background_work", () => {
  const run = (backend: SessionBackend, id: string) =>
    callSessionTool(sessionTools(backend), "background_work", {
      session_id: id,
    })

  it("moves what a session waits on, and stops nothing", async () => {
    const h = fakeHarness()
    const id = h.addSession()
    h.runs(id, "sleep 60")
    expect(await run(h.backend, id)).toMatchObject({
      structuredContent: { sent: true, acknowledged: true, moved: true },
    })
    expect(h.running(id)).toEqual({
      foreground: null,
      background: ["sleep 60"],
    })
    expect(h.interrupts(id)).toBe(0)
  })

  it("changes nothing when there is nothing to move", async () => {
    const h = fakeHarness()
    const id = h.addSession()
    expect(await run(h.backend, id)).toMatchObject({
      structuredContent: { moved: false },
    })
    expect(h.running(id)).toEqual({ foreground: null, background: [] })
  })

  it("is not there for a provider without the capability", async () => {
    const { background: _, ...without } = fakeHarness().backend
    expect(sessionTools(without).map((t) => t.name)).not.toContain(
      "background_work",
    )
  })
})

describe("compact.instructions", () => {
  it("brings compact_session's instructions argument", () => {
    const { backend } = fakeHarness()
    const props = (b: typeof backend) =>
      Object.keys(
        (sessionTools(b)
          .find((t) => t.name === "compact_session")!
          .inputSchema().properties ?? {}) as object,
      )
    expect(props(backend)).toContain("instructions")
    const without = {
      ...backend,
      compaction: { ...backend.compaction!, instructions: false },
    }
    expect(props(without)).toEqual(["session_id"])
  })
})

describe("delete_session", () => {
  const has = (b: SessionBackend) =>
    sessionTools(b).find((t) => t.name === "delete_session")

  it("is destructive, and not there without the capability", () => {
    const { backend } = fakeHarness()
    expect(has(backend)!.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
    })
    const { deletion: _deletion, ...without } = backend
    expect(has(without)).toBeUndefined()
    expect(sessionTools(without).map((t) => t.name)).toContain(
      "archive_session",
    )
  })

  it("leaves a session that waits on a prompt", async () => {
    const h = fakeHarness()
    const id = h.addSession()
    h.askPermission(id, "req_1", "Bash", { command: "ls" })
    const r = await callSessionTool(sessionTools(h.backend), "delete_session", {
      session_id: id,
    })
    expect(r.structuredContent).toEqual({ deleted: false, reason: "running" })
  })

  it("answers any other failure as an error", async () => {
    const h = fakeHarness()
    const tools = sessionTools({
      ...h.backend,
      deletion: {
        async delete() {
          throw new BackendFailure("The host is away.")
        },
      },
    })
    const r = await callSessionTool(tools, "delete_session", {
      session_id: h.addSession(),
    })
    expect(r.isError).toBe(true)
    expect(code(r)).toBe("backend")
  })
})
