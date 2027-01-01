import type { CallToolResult } from "@modelcontextprotocol/server"
import { describe, expect, it } from "vitest"

import type { SessionBackend } from "../backend"
import {
  capabilitiesOf,
  OPERATIONS,
  operationsFor,
  PROTOCOL,
  type Capability,
} from "../capabilities"
import { callSessionTool, SESSION_META_KEYS } from "../mcp/server"
import { sessionTools } from "../mcp/tools"
import { PROVIDERS } from "../providers"
import { MAX_ITEM_CHARS, MAX_SHOWN_INPUT_CHARS } from "../rules"
import type { Harness } from "./fake"

/**
 * The conformance suite: what every provider's backend must do, whichever
 * it is. A provider runs it with a harness that can stage what a session
 * does (its own fake of the service behind it):
 *
 *   describeBackend("my provider", () => myHarness())
 *
 * Tool calls go through the shared MCP tools, so a backend that passes
 * serves them as they are, every answer checked against the tool's own
 * output schema. A capability's checks run only when the backend has it.
 */

/** The members of a backend that make up each capability. */
const MEMBERS: Record<Capability, (keyof SessionBackend)[]> = {
  prompts: ["prompts"],
  questions: ["prompts"],
  btw: ["sideQuestions"],
  compact: ["compaction"],
  "compact.instructions": ["compaction"],
  commands: ["commands"],
  "repos.add": ["repos"],
  environments: ["environments"],
  "environments.create": ["environments"],
  "usage.plan": ["usage"],
  "usage.tokens": ["usage"],
  archive: ["archive"],
  delete: ["deletion"],
  rename: ["titles"],
  models: ["models"],
  signin: ["signin"],
  priority: ["priority"],
  connectors: ["connectors"],
  minimal: ["minimal"],
  optional_repo: ["optionalRepo"],
  background: ["background"],
}

/** The core of a backend alone: its required members, bound to it. */
export function coreOf(backend: SessionBackend): SessionBackend {
  const b = backend
  return {
    provider: b.provider,
    ...(b.limits ? { limits: b.limits } : {}),
    ...(b.notes ? { notes: b.notes } : {}),
    sessionId: b.sessionId.bind(b),
    list: b.list.bind(b),
    get: b.get.bind(b),
    status: b.status.bind(b),
    send: b.send.bind(b),
    interrupt: b.interrupt.bind(b),
    start: b.start.bind(b),
  }
}

const QUESTIONS = {
  questions: [
    {
      question: "Which one?",
      header: "Pick",
      multiSelect: false,
      options: [
        { label: "A", description: "a" },
        { label: "B", description: "b" },
      ],
    },
  ],
}

const said = (result: CallToolResult) =>
  (result.content[0] as { text: string }).text
const codeOf = (result: CallToolResult) =>
  (result._meta?.[SESSION_META_KEYS.error] as { code?: string } | undefined)
    ?.code

export function describeBackend(name: string, harness: () => Harness) {
  function tools() {
    const h = harness()
    const specs = sessionTools(h.backend)
    const caps = new Set(capabilitiesOf(h.backend))
    const reported: unknown[] = []
    const report = (event: unknown) => reported.push(event)
    async function call(tool: string, args: Record<string, unknown> = {}) {
      return callSessionTool(specs, tool, args, { report })
    }
    async function ok(tool: string, args: Record<string, unknown> = {}) {
      const result = await call(tool, args)
      if (result.isError)
        throw new Error(
          `${tool}: ${said(result)} ${reported.length ? JSON.stringify(reported) : ""}`,
        )
      return result.structuredContent as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
    }
    return { h, specs, caps, call, ok }
  }

  describe(`the agent sessions contract: ${name}`, () => {
    it("serves the core, and a tool only with its capability", () => {
      const { backend } = harness()
      const caps = capabilitiesOf(backend)
      const names = (b: SessionBackend) => sessionTools(b).map((t) => t.name)
      const core = coreOf(backend)
      expect(capabilitiesOf(core)).toEqual([])
      expect(names(core)).toEqual(operationsFor([]).map((o) => o.tool))
      expect(names(backend)).toEqual(operationsFor(caps).map((o) => o.tool))
      for (const cap of caps) {
        const just = { ...core } as SessionBackend
        for (const member of MEMBERS[cap])
          Object.assign(just, { [member]: backend[member] })
        expect(capabilitiesOf(just), cap).toContain(cap)
        for (const op of OPERATIONS.filter((o) => o.capability === cap))
          expect(names(just), cap).toContain(op.tool)
      }
    })

    it("states every tool's tier in its annotations", () => {
      const { backend } = harness()
      for (const tool of sessionTools(backend)) {
        const op = OPERATIONS.find((o) => o.tool === tool.name)!
        const a = tool.annotations
        expect(a.readOnlyHint, tool.name).toBe(op.tier === "read")
        expect(a.destructiveHint, tool.name).toBe(op.tier === "destructive")
        expect(typeof a.idempotentHint, tool.name).toBe("boolean")
        expect(typeof a.openWorldHint, tool.name).toBe("boolean")
      }
    })

    it("says what it is and what it can do", async () => {
      const { h, ok } = tools()
      const info = await ok("provider_info")
      expect(info.protocol).toBe(PROTOCOL)
      expect(info.provider).toBe(h.backend.provider.kind)
      expect(info.capabilities).toEqual(capabilitiesOf(h.backend))
    })

    it("refuses an argument its capabilities do not bring", async () => {
      const { h, caps, call } = tools()
      const id = h.addSession()
      if (!caps.has("priority")) {
        const r = await call("send_message", {
          session_id: id,
          message: "go",
          priority: "now",
        })
        expect(codeOf(r)).toBe("invalid_arguments")
      }
      if (!caps.has("models")) {
        const r = await call("start_session", {
          repo: "kaperkunde/pcp",
          task: "Fix it",
          model: "x",
        })
        expect(codeOf(r)).toBe("invalid_arguments")
      }
    })

    it("refuses what is not one of its session ids", () => {
      const { backend, addSession } = harness()
      const id = addSession()
      expect(backend.sessionId(id)).toBe(id)
      expect(() => backend.sessionId("../etc")).toThrow(/session id/)
    })

    it("lists sessions, and leaves archived ones out unless asked", async () => {
      const { h, caps, ok } = tools()
      const id = h.addSession()
      const other = h.addSession()
      const ids = async (include_archived: boolean) =>
        (await ok("list_sessions", { include_archived })).sessions
          .map((s: { id: string }) => s.id)
          .sort()
      expect(await ids(false)).toEqual([id, other].sort())
      if (!caps.has("archive")) return
      expect(await ok("archive_session", { session_id: other })).toEqual({
        archived: true,
        already: false,
      })
      expect(await ok("archive_session", { session_id: other })).toMatchObject({
        already: true,
      })
      expect(await ids(false)).toEqual([id])
      expect(await ids(true)).toEqual([id, other].sort())
      expect((await ok("session_status", { session_id: other })).state).toBe(
        "done",
      )
      await ok("unarchive_session", { session_id: other })
      expect(await ids(false)).toEqual([id, other].sort())
    })

    it("deletes a session for good, and a second call is no error", async () => {
      const { h, caps, call, ok } = tools()
      if (!caps.has("delete")) return
      const id = h.addSession()
      const other = h.addSession()
      const gone = async (session_id: string) => {
        const { sessions } = await ok("list_sessions", {
          include_archived: true,
        })
        expect(sessions.map((s: { id: string }) => s.id)).not.toContain(
          session_id,
        )
        expect(codeOf(await call("get_session", { session_id }))).toBe(
          "not_found",
        )
      }
      expect(await ok("delete_session", { session_id: id })).toEqual({
        deleted: true,
        already: false,
      })
      await gone(id)
      expect(await ok("delete_session", { session_id: id })).toEqual({
        deleted: true,
        already: true,
      })
      await ok("get_session", { session_id: other })
      if (!caps.has("archive")) return
      // Archived is not deleted: there is still something to delete.
      await ok("archive_session", { session_id: other })
      expect(await ok("delete_session", { session_id: other })).toEqual({
        deleted: true,
        already: false,
      })
      await gone(other)
    })

    it("leaves a working session as it is when asked to delete it", async () => {
      const { h, caps, ok } = tools()
      if (!caps.has("delete")) return
      const id = h.addSession()
      h.hear(id, "Go")
      const before = await ok("session_status", { session_id: id })
      expect(before.state).toBe("working")
      expect(await ok("delete_session", { session_id: id })).toEqual({
        deleted: false,
        reason: "running",
      })
      const after = await ok("session_status", { session_id: id })
      expect(after.state).toBe("working")
      expect(after.recent).toEqual(before.recent)
      h.endTurn(id, "Done")
      expect(await ok("delete_session", { session_id: id })).toEqual({
        deleted: true,
        already: false,
      })
    })

    it("says when the host will not delete a session", async () => {
      const { h, caps, ok } = tools()
      if (!caps.has("delete") || !h.refusesDeletion) return
      const id = h.addSession()
      h.refusesDeletion(id)
      expect(await ok("delete_session", { session_id: id })).toEqual({
        deleted: false,
        reason: "not_supported",
      })
      await ok("get_session", { session_id: id })
    })

    it("renames a session", async () => {
      const { h, caps, ok } = tools()
      if (!caps.has("rename")) return
      const id = h.addSession()
      await ok("rename_session", { session_id: id, title: "New name" })
      const { session } = await ok("get_session", { session_id: id })
      expect(session.title).toBe("New name")
    })

    it("answers null, never leaves a field out", async () => {
      const { h, ok } = tools()
      const id = h.addSession()
      const { session } = await ok("get_session", { session_id: id })
      for (const key of ["native_id", "limited", "usage", "pending_note"])
        expect(session, key).toHaveProperty(key)
      const status = await ok("session_status", { session_id: id })
      for (const key of ["context", "usage", "last_compaction", "next_cursor"])
        expect(status, key).toHaveProperty(key)
    })

    it("ends each turn with a result item, newer than what it wrote", async () => {
      const { h, ok } = tools()
      const id = h.addSession()
      for (const turn of ["one", "two"]) {
        h.hear(id, `ask ${turn}`)
        h.work(id, {
          thinking: "THOUGHTS",
          input: "TOOL INPUT",
          result: "TOOL RESULT",
          text: `did ${turn}`,
        })
        expect((await ok("session_status", { session_id: id })).state).toBe(
          "working",
        )
        h.endTurn(id, `done ${turn}`)
      }
      const status = await ok("session_status", { session_id: id })
      expect(status.state).toBe("waiting")
      expect(
        status.recent
          .filter((i: { text?: string }) => i.text !== undefined)
          .map((i: { kind: string; text: string }) => [i.kind, i.text]),
      ).toEqual(
        ["two", "one"].flatMap((turn) => [
          ["result", `done ${turn}`],
          ["assistant", `did ${turn}`],
          ["user", `ask ${turn}`],
        ]),
      )
      const seqs = status.recent.map((i: { seq: number }) => i.seq)
      expect(seqs).toEqual([...seqs].sort((a, b) => b - a))
      expect(status.messages.map((m: { text: string }) => m.text)).toEqual([
        "did two",
        "did one",
      ])
      expect(JSON.stringify(status)).not.toMatch(/THOUGHTS|TOOL INPUT|RESULT/)
    })

    it("says when the session was last compacted, or that it cannot tell", async () => {
      const { h, ok } = tools()
      const id = h.addSession()
      h.hear(id, "Go")
      const before = await ok("session_status", { session_id: id })
      if (before.last_compaction_note !== null) return
      expect(before.last_compaction).toBeNull()
      h.compacts(id)
      expect(await ok("session_status", { session_id: id })).toMatchObject({
        last_compaction: { seq: expect.any(Number), at: expect.any(String) },
        last_compaction_note: null,
      })
    })

    it("cuts long text", async () => {
      const { h, ok } = tools()
      const id = h.addSession()
      h.hear(id, "x".repeat(MAX_ITEM_CHARS * 2))
      const { recent } = await ok("session_status", { session_id: id })
      expect(recent[0].text.length).toBeLessThanOrEqual(MAX_ITEM_CHARS + 1)
    })

    it("allows a permission prompt once, and only with its input as shown", async () => {
      const { h, caps, call, ok } = tools()
      if (!caps.has("prompts")) return
      const id = h.addSession()
      h.askPermission(id, "req_1", "Bash", { command: "echo hi" })
      const status = await ok("session_status", { session_id: id })
      expect(status.state).toBe("needs_permission")
      expect(status.pending_permission).toMatchObject({
        request_id: "req_1",
        tool: "Bash",
        input: '{"command":"echo hi"}',
        input_withheld: null,
      })
      const allow = { session_id: id, request_id: "req_1", decision: "allow" }
      expect((await call("answer_permission", allow)).isError).toBe(true)
      expect(
        (
          await call("answer_permission", {
            ...allow,
            expected_input: '{"command":"rm"}',
          })
        ).isError,
      ).toBe(true)
      expect(h.answers()).toEqual([])
      const right = {
        ...allow,
        expected_input: status.pending_permission.input,
      }
      const both = await Promise.all([
        call("answer_permission", right),
        call("answer_permission", right),
      ])
      expect(both.map((r) => r.isError ?? false)).toEqual([false, true])
      expect(said(both[1]!)).toMatch(/answered once/)
      expect(h.answers()).toEqual([
        {
          requestId: "req_1",
          response: { kind: "allow", input: { command: "echo hi" } },
        },
      ])
    })

    it.each([
      ["a secret", { command: `echo sk-ant-oat01-${"a".repeat(40)}` }],
      ["hidden characters", { command: "echo \u202e hi" }],
      ["too much", { command: "x".repeat(MAX_SHOWN_INPUT_CHARS) }],
    ])(
      "withholds an input with %s, which can then only be denied",
      async (_why, input) => {
        const { h, caps, call, ok } = tools()
        if (!caps.has("prompts")) return
        const id = h.addSession()
        h.askPermission(id, "req_1", "Bash", input)
        const { session } = await ok("get_session", { session_id: id })
        expect(session.pending_permission.input).toBeNull()
        expect(session.pending_permission.input_withheld).toBeTruthy()
        const answer = { session_id: id, request_id: "req_1" }
        expect(
          (
            await call("answer_permission", {
              ...answer,
              decision: "allow",
              expected_input: JSON.stringify(input),
            })
          ).isError,
        ).toBe(true)
        expect(h.answers()).toEqual([])
        await ok("answer_permission", { ...answer, decision: "deny" })
        expect(h.answers()).toEqual([
          {
            requestId: "req_1",
            response: { kind: "deny", message: "The owner denied this." },
          },
        ])
      },
    )

    it("answers a question once, and never as a permission", async () => {
      const { h, caps, call, ok } = tools()
      if (!caps.has("questions")) return
      const id = h.addSession()
      h.askQuestion(id, "req_q", QUESTIONS)
      const status = await ok("session_status", { session_id: id })
      expect(status.state).toBe("needs_answer")
      expect(status.pending_permission).toBeNull()
      expect(status.pending_question.questions[0].question).toBe("Which one?")
      if (caps.has("prompts")) {
        const wrong = await call("answer_permission", {
          session_id: id,
          request_id: "req_q",
          decision: "deny",
        })
        expect(said(wrong)).toMatch(/answer_question/)
      }
      const answer = {
        session_id: id,
        request_id: "req_q",
        answers: [{ question: "Which one?", choices: ["A"] }],
      }
      expect((await ok("answer_question", answer)).answers).toEqual([
        { question: "Which one?", answer: "A" },
      ])
      expect((await call("answer_question", answer)).isError).toBe(true)
      expect(h.answers()).toEqual([
        {
          requestId: "req_q",
          response: {
            kind: "allow",
            input: { ...QUESTIONS, answers: { "Which one?": "A" } },
          },
        },
      ])
    })

    it("serves what its optional capabilities answer", async () => {
      const { h, caps, ok } = tools()
      const id = h.addSession()
      if (caps.has("btw"))
        expect(
          await ok("ask_session", { session_id: id, question: "Well?" }),
        ).toMatchObject({ request_id: expect.any(String) })
      if (caps.has("environments"))
        expect(
          (await ok("list_environments")).environments.length,
        ).toBeGreaterThan(0)
      if (caps.has("usage.plan"))
        expect((await ok("plan_usage")).summary).toEqual(expect.any(String))
      if (caps.has("usage.tokens"))
        expect(await ok("token_usage", { session_id: id })).toMatchObject({
          scope: "session",
        })
      if (caps.has("models")) {
        const { models } = await ok("list_models")
        expect(models.length).toBeGreaterThan(0)
      }
      if (caps.has("compact"))
        expect(await ok("compact_session", { session_id: id })).toMatchObject({
          sent: true,
        })
      if (caps.has("background")) {
        const answer = await ok("background_work", { session_id: id })
        expect(answer).toMatchObject({
          sent: true,
          acknowledged: expect.any(Boolean),
        })
        expect([true, false, null]).toContain(answer.moved)
      }
      if (caps.has("commands"))
        expect(
          await ok("run_command", { session_id: id, command: "/model x" }),
        ).toMatchObject({ sent: true })
      if (caps.has("repos.add"))
        expect(
          await ok("add_session_repos", {
            session_id: id,
            repos: ["kaperkunde/other"],
          }),
        ).toMatchObject({ requested: ["kaperkunde/other"] })
      if (caps.has("signin"))
        expect(await ok("login_status")).toMatchObject({
          signed_in: expect.any(Boolean),
        })
    })

    it("sends a message, interrupts and starts", async () => {
      const { h, ok } = tools()
      const id = h.addSession()
      expect(
        await ok("send_message", { session_id: id, message: "go" }),
      ).toEqual({ sent: true, interrupted: null })
      expect(await ok("interrupt_session", { session_id: id })).toMatchObject({
        sent: true,
      })
      const started = await ok("start_session", {
        repo: "kaperkunde/pcp",
        task: "Fix it",
      })
      expect(started.repos).toEqual(["kaperkunde/pcp"])
      expect(started).toHaveProperty("launch_id")
    })

    it("starts a minimal session, or refuses to", async () => {
      const { caps, call, ok } = tools()
      const start = { repo: "kaperkunde/pcp", task: "Fix it" }
      if (!caps.has("minimal")) {
        const r = await call("start_session", { ...start, minimal: true })
        expect(codeOf(r)).toBe("invalid_arguments")
        await ok("start_session", { ...start, minimal: false })
        return
      }
      if (caps.has("connectors")) {
        const both = { ...start, minimal: true, connectors: true }
        expect(codeOf(await call("start_session", both))).toBe("refused")
      }
      const started = await ok("start_session", { ...start, minimal: true })
      // Connectors it could not leave out are said in the note.
      if (started.connectors.length > 0) expect(started.note).toBeTruthy()
    })

    it("starts a session without a repository, or refuses to", async () => {
      const { caps, call, ok } = tools()
      const start = { task: "Look into it" }
      if (!caps.has("optional_repo")) {
        const r = await call("start_session", start)
        expect(codeOf(r)).toBe("invalid_arguments")
        return
      }
      const branch = { ...start, branch: "main" }
      expect(codeOf(await call("start_session", branch))).toBe("refused")
      expect((await ok("start_session", start)).repos).toEqual([])
    })
  })
}

/**
 * Checks a provider's backend against its entry in PROVIDERS, so the
 * spec's differences table says what it does.
 */
export function describeProfile(kind: string, backend: () => SessionBackend) {
  describe(`the provider profile: ${kind}`, () => {
    it("has the capabilities its entry in PROVIDERS says", () => {
      const profile = PROVIDERS.find((p) => p.kind === kind)
      expect(profile, `no entry ${kind} in PROVIDERS`).toBeDefined()
      expect(capabilitiesOf(backend())).toEqual([...profile!.capabilities])
    })
  })
}
