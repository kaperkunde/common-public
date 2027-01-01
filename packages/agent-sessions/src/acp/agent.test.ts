import { readFileSync } from "node:fs"
import { join } from "node:path"
import { PassThrough } from "node:stream"

import { Ajv2020 } from "ajv/dist/2020.js"
import { describe, expect, it } from "vitest"

import { META_KEY } from "../capabilities"
import { coreOf } from "../conformance/contract"
import { fakeHarness, type FakeHarness } from "../conformance/fake"
import type { SessionBackend } from "../backend"
import { createAcpAgent, serveAcpStdio, type AcpMessage } from "./agent"

/** ACP's own v1 schema, from its SDK: every message is checked against it. */
const SCHEMA = JSON.parse(
  readFileSync(
    join(
      import.meta.dirname,
      "../../node_modules/@agentclientprotocol/sdk/schema/v1/schema.json",
    ),
    "utf8",
  ),
) as { $defs: Record<string, unknown> }
const ajv = new Ajv2020({
  strict: false,
  allErrors: true,
  validateFormats: false,
})
ajv.addSchema({ ...SCHEMA, $id: "acp" })
const RESULT_OF: Record<string, string> = {
  initialize: "InitializeResponse",
  "session/new": "NewSessionResponse",
  "session/list": "ListSessionsResponse",
  "session/prompt": "PromptResponse",
  "session/set_title": "SetSessionTitleResponse",
}
const PARAMS_OF: Record<string, string> = {
  "session/update": "SessionNotification",
  "session/request_permission": "RequestPermissionRequest",
}
function conforms(definition: string, value: unknown) {
  const validate = ajv.getSchema(`acp#/$defs/${definition}`)!
  const valid = validate(value)
  expect(valid ? [] : validate.errors, definition).toEqual([])
}

function client(options: {
  h?: FakeHarness
  backend?: SessionBackend
  onPermission?: (params: Record<string, unknown>) => unknown
}) {
  const h = options.h ?? fakeHarness()
  const sent: AcpMessage[] = []
  const methods = new Map<string | number, string>()
  let id = 0
  const agent = createAcpAgent(options.backend ?? h.backend, {
    pollMs: 100,
    send(message) {
      sent.push(message)
      if (message.method && message.id != null) {
        const schema = PARAMS_OF[message.method]
        if (schema) conforms(schema, message.params)
        const answer = options.onPermission?.(
          message.params as Record<string, unknown>,
        ) ?? { outcome: { outcome: "cancelled" } }
        void agent.receive({ jsonrpc: "2.0", id: message.id, result: answer })
      } else if (message.method) {
        const schema = PARAMS_OF[message.method]
        if (schema) conforms(schema, message.params)
      }
    },
  })
  async function request(method: string, params: Record<string, unknown> = {}) {
    const rid = ++id
    methods.set(rid, method)
    await agent.receive({ jsonrpc: "2.0", id: rid, method, params })
    const answer = sent.find((m) => m.id === rid && !m.method)!
    if (answer.result !== undefined && RESULT_OF[method])
      conforms(RESULT_OF[method], answer.result)
    return answer
  }
  const updates = () =>
    sent
      .filter((m) => m.method === "session/update")
      .map((m) => (m.params as { update: Record<string, unknown> }).update)
  return { h, agent, request, sent, updates }
}

describe("the ACP door", () => {
  it("initializes as ACP v1, with the extension in _meta", async () => {
    const { request, h } = client({})
    const { result } = await request("initialize", {
      protocolVersion: 1,
      clientCapabilities: {},
    })
    expect(result).toMatchObject({
      protocolVersion: 1,
      agentCapabilities: {
        sessionCapabilities: { list: {}, title: {} },
        _meta: {
          [META_KEY]: {
            protocol: "agent-sessions/0",
            provider: "fake",
          },
        },
      },
    })
    const core = client({ backend: coreOf(h.backend) })
    const bare = await core.request("initialize", { protocolVersion: 1 })
    expect(
      (bare.result as { agentCapabilities: { sessionCapabilities: object } })
        .agentCapabilities.sessionCapabilities,
    ).toEqual({ list: {} })
  })

  it("starts a session with session/new, and wants repo and task", async () => {
    const { request } = client({})
    const refused = await request("session/new", { cwd: "/", mcpServers: [] })
    expect(refused.error).toMatchObject({
      code: -32602,
      data: { "gg.pcp/error": "invalid_arguments" },
    })
    const { result } = await request("session/new", {
      cwd: "/",
      mcpServers: [],
      _meta: { [META_KEY]: { repo: "kaperkunde/pcp", task: "Fix it" } },
    })
    expect(result).toMatchObject({
      sessionId: "fake-1",
      _meta: { [META_KEY]: { repos: ["kaperkunde/pcp"] } },
    })
  })

  it("starts without a repository only with the capability", async () => {
    const { request, h } = client({})
    const params = {
      cwd: "/",
      mcpServers: [],
      _meta: { [META_KEY]: { task: "Look into it" } },
    }
    const { result } = await request("session/new", params)
    expect(result).toMatchObject({ _meta: { [META_KEY]: { repos: [] } } })
    const core = client({ backend: coreOf(h.backend) })
    expect((await core.request("session/new", params)).error).toMatchObject({
      code: -32602,
      data: { "gg.pcp/error": "invalid_arguments" },
    })
    expect(h.starts()).toHaveLength(1)
  })

  it("starts a minimal session with minimal in _meta", async () => {
    const { request, h } = client({})
    const start = { repo: "kaperkunde/pcp", task: "Fix it", minimal: true }
    const params = { cwd: "/", mcpServers: [], _meta: { [META_KEY]: start } }
    expect((await request("session/new", params)).error).toBeUndefined()
    expect(h.starts()).toMatchObject([{ minimal: true, connectors: false }])
    const core = client({ backend: coreOf(h.backend) })
    expect((await core.request("session/new", params)).error).toMatchObject({
      code: -32602,
      data: { "gg.pcp/error": "invalid_arguments" },
    })
    expect(h.starts()).toHaveLength(1)
  })

  it("lists sessions with session/list, and refuses a cursor it never gave", async () => {
    const { request, h } = client({})
    const id = h.addSession()
    const { result } = await request("session/list", {})
    expect(result).toMatchObject({
      sessions: [
        {
          sessionId: id,
          cwd: "/",
          _meta: { [META_KEY]: { status: "active" } },
        },
      ],
    })
    expect((await request("session/list", { cursor: "x" })).error?.code).toBe(
      -32602,
    )
  })

  it("follows a prompt turn: sends, streams what the session writes, stops at the end", async () => {
    const { request, h, updates } = client({})
    const id = h.addSession()
    const turn = request("session/prompt", {
      sessionId: id,
      prompt: [{ type: "text", text: "Fix the bug" }],
      _meta: { [META_KEY]: { priority: "next" } },
    })
    await new Promise((r) => setTimeout(r, 150))
    h.work(id, { thinking: "", input: "", result: "", text: "Fixed it." })
    h.endTurn(id, "done")
    const { result } = await turn
    expect(result).toMatchObject({
      stopReason: "end_turn",
      _meta: { [META_KEY]: { state: "waiting" } },
    })
    expect(h.sent(id)).toEqual([{ message: "Fix the bug", priority: "next" }])
    expect(updates()).toContainEqual(
      expect.objectContaining({
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "Fixed it." },
      }),
    )
  })

  it("asks the client about a permission prompt, once, and allows it with the exact input", async () => {
    const asked: Record<string, unknown>[] = []
    const { request, h } = client({
      onPermission(params) {
        asked.push(params)
        return { outcome: { outcome: "selected", optionId: "allow_once" } }
      },
    })
    const id = h.addSession()
    const turn = request("session/prompt", {
      sessionId: id,
      prompt: [{ type: "text", text: "Go" }],
    })
    await new Promise((r) => setTimeout(r, 150))
    h.askPermission(id, "req_1", "Bash", { command: "ls" })
    await new Promise((r) => setTimeout(r, 250))
    h.endTurn(id, "done")
    expect((await turn).result).toMatchObject({ stopReason: "end_turn" })
    expect(asked).toHaveLength(1)
    expect(
      (asked[0]!.options as { kind: string }[]).map((o) => o.kind),
    ).toEqual(["allow_once", "reject_once"])
    expect(h.answers()).toEqual([
      {
        requestId: "req_1",
        response: { kind: "allow", input: { command: "ls" } },
      },
    ])
  })

  it("cancels a turn with session/cancel, and interrupts the session", async () => {
    const { request, agent, h } = client({})
    const id = h.addSession()
    const turn = request("session/prompt", {
      sessionId: id,
      prompt: [{ type: "text", text: "Go" }],
    })
    await new Promise((r) => setTimeout(r, 50))
    await agent.receive({
      jsonrpc: "2.0",
      method: "session/cancel",
      params: { sessionId: id },
    })
    expect((await turn).result).toMatchObject({ stopReason: "cancelled" })
    expect(h.interrupts(id)).toBe(1)
  })

  it("serves the extension methods with the tools' arguments and answers", async () => {
    const { request, h } = client({})
    const id = h.addSession()
    h.hear(id, "hello")
    const status = await request("_gg.pcp/sessions/status", {
      session_id: id,
      events: 5,
      messages: 0,
    })
    expect(status.result).toMatchObject({ state: "working" })
    const missing = await request("_gg.pcp/sessions/get", {
      session_id: "fake-99",
    })
    expect(missing.error).toMatchObject({
      code: -32002,
      data: { "gg.pcp/error": "not_found" },
    })
    expect((await request("_gg.pcp/nothing")).error?.code).toBe(-32601)
    const core = client({ backend: coreOf(h.backend) })
    expect((await core.request("_gg.pcp/models/list")).error).toMatchObject({
      code: -32601,
      data: { "gg.pcp/error": "unsupported" },
    })
    expect(
      (await core.request("session/set_title", { sessionId: id, title: "x" }))
        .error?.code,
    ).toBe(-32601)
  })

  it("deletes a session only with the capability", async () => {
    const { request, h } = client({})
    const id = h.addSession()
    const params = { session_id: id }
    const core = client({ backend: coreOf(h.backend) })
    expect(
      (await core.request("_gg.pcp/sessions/delete", params)).error,
    ).toMatchObject({ code: -32601, data: { "gg.pcp/error": "unsupported" } })
    expect((await request("_gg.pcp/sessions/delete", params)).result).toEqual({
      deleted: true,
      already: false,
    })
    expect((await request("_gg.pcp/sessions/delete", params)).result).toEqual({
      deleted: true,
      already: true,
    })
  })

  it("speaks newline-delimited JSON over stdio", async () => {
    const input = new PassThrough()
    const output = new PassThrough()
    let text = ""
    output.on("data", (chunk: Buffer) => (text += chunk.toString()))
    const served = serveAcpStdio(fakeHarness().backend, { input, output })
    input.write(
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1}}\n',
    )
    input.write("not json\n")
    input.end('{"jsonrpc":"2.0","method":"some/notification"}')
    await served
    const lines = text
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l))
    expect(lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 1, result: expect.any(Object) }),
        expect.objectContaining({
          id: null,
          error: expect.objectContaining({ code: -32700 }),
        }),
      ]),
    )
    expect(lines).toHaveLength(2)
  })
})
