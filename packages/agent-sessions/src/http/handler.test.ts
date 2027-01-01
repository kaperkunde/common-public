import { describe, expect, it } from "vitest"

import { DEFAULT_LIMITS } from "../capabilities"
import { coreOf } from "../conformance/contract"
import { fakeHarness } from "../conformance/fake"
import { BackendFailure, markStarted } from "../errors"
import type { SessionBackend } from "../backend"
import { createHttpHandler } from "./handler"

const TOKEN = "test-token"
const auth = { authorization: `Bearer ${TOKEN}` }

function door(backend?: SessionBackend) {
  const h = fakeHarness()
  const handle = createHttpHandler(backend ?? h.backend, {
    token: TOKEN,
    basePath: "/api",
    pollMs: 250,
  })
  const call = (path: string, init: RequestInit = {}) =>
    handle(
      new Request(`http://localhost/api${path}`, {
        ...init,
        headers: { ...auth, ...(init.headers as object) },
      }),
    )
  const post = (path: string, body: unknown, method = "POST") =>
    call(path, {
      method,
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    })
  return { h, handle, call, post }
}

describe("the HTTP door", () => {
  it("takes a task and a message of the longest default length, and no longer", async () => {
    const { h, post } = door()
    const id = h.addSession()
    // Line breaks: each is two characters of JSON.
    const longest = "x" + "\n".repeat(DEFAULT_LIMITS.task_chars - 1)
    const start = (task: string) =>
      post("/sessions", { repo: "kaperkunde/pcp", task })
    const send = (message: string) =>
      post(`/sessions/${id}/messages`, { message })
    for (const call of [start, send]) {
      expect((await call(longest)).ok).toBe(true)
      expect((await call(longest + "x")).status).toBe(400)
    }
  })

  it("wants the bearer token", async () => {
    const { handle } = door()
    for (const authorization of [undefined, "Bearer wrong", "Basic x"]) {
      const r = await handle(
        new Request("http://localhost/api/provider", {
          headers: authorization ? { authorization } : {},
        }),
      )
      expect(r.status).toBe(401)
      expect(r.headers.get("www-authenticate")).toMatch(/^Bearer/)
    }
  })

  it("serves the OpenAPI document without one", async () => {
    const { handle } = door()
    const r = await handle(new Request("http://localhost/api/openapi.json"))
    expect(r.status).toBe(200)
    expect((await r.json()).openapi).toBe("3.1.0")
  })

  it("runs each operation as its tool: path, query and body", async () => {
    const { h, call, post } = door()
    const id = h.addSession()
    expect((await (await call("/provider")).json()).provider).toBe("fake")
    const list = await (await call("/sessions?limit=5")).json()
    expect(list.sessions.map((s: { id: string }) => s.id)).toEqual([id])
    const sent = await post(`/sessions/${id}/messages`, {
      message: "go",
      priority: "now",
    })
    expect(sent.status).toBe(200)
    expect(h.sent(id)).toEqual([{ message: "go", priority: "now" }])
    const status = await (
      await call(`/sessions/${id}/status?events=5&messages=1`)
    ).json()
    expect(status.messages).toEqual([])
    expect(status.recent[0]).toMatchObject({ kind: "user", text: "go" })
    const renamed = await post(`/sessions/${id}`, { title: "New" }, "PATCH")
    expect(renamed.status).toBe(200)
  })

  it("deletes a session with DELETE, and answers 501 without the capability", async () => {
    const { h, call } = door()
    const id = h.addSession()
    const remove = async () => {
      const r = await call(`/sessions/${id}`, { method: "DELETE" })
      return [r.status, await r.json()]
    }
    h.hear(id, "Go")
    expect(await remove()).toEqual([200, { deleted: false, reason: "running" }])
    h.endTurn(id, "Done")
    expect(await remove()).toEqual([200, { deleted: true, already: false }])
    expect(await remove()).toEqual([200, { deleted: true, already: true }])
    const core = door(coreOf(h.backend))
    const r = await core.call(`/sessions/${id}`, { method: "DELETE" })
    expect(r.status).toBe(501)
  })

  it("answers errors with their status and code", async () => {
    const { call, post } = door()
    const missing = await call("/sessions/fake-99")
    expect(missing.status).toBe(404)
    expect((await missing.json()).error.code).toBe("not_found")
    const bad = await call("/sessions?limit=many")
    expect(bad.status).toBe(400)
    expect((await bad.json()).error.code).toBe("invalid_arguments")
    const notJson = await call("/sessions", {
      method: "POST",
      body: "repo=x",
      headers: { "content-type": "text/plain" },
    })
    expect(notJson.status).toBe(400)
    expect((await post("/sessions", { repo: "a/b" }, "PUT")).status).toBe(405)
    expect((await call("/nothing")).status).toBe(404)
  })

  it("answers 501 for an operation the provider lacks", async () => {
    const { h } = door()
    const { call } = door(coreOf(h.backend))
    const r = await call("/models")
    expect(r.status).toBe(501)
    expect((await r.json()).error.code).toBe("unsupported")
  })

  it("starts a minimal session, and answers 400 without the capability", async () => {
    const { h, post } = door()
    const start = { repo: "kaperkunde/pcp", task: "Go", minimal: true }
    expect((await post("/sessions", start)).status).toBe(200)
    expect(h.starts()).toMatchObject([{ minimal: true, connectors: false }])
    const both = await post("/sessions", { ...start, connectors: true })
    expect(both.status).toBe(422)
    const core = door(coreOf(h.backend))
    expect((await core.post("/sessions", start)).status).toBe(400)
    expect(h.starts()).toHaveLength(1)
  })

  it("names the session a failed start left, and never starts again", async () => {
    const { h } = door()
    let starts = 0
    const failing: SessionBackend = {
      ...h.backend,
      async start() {
        starts++
        throw markStarted(new BackendFailure("It went quiet."), "fake-7")
      },
    }
    const { post } = door(failing)
    const r = await post("/sessions", { repo: "kaperkunde/pcp", task: "Go" })
    expect(r.status).toBe(502)
    const body = await r.json()
    expect(body.error).toMatchObject({
      code: "backend",
      started_session: "fake-7",
    })
    expect(body.error.message).toMatch(
      /^Session fake-7 started \(It went quiet\.\)/,
    )
    expect(starts).toBe(1)
  })

  it("streams a session's items, its state and its prompts", async () => {
    const { h, call } = door()
    const id = h.addSession()
    h.hear(id, "hello")
    const controller = new AbortController()
    const r = await call(`/sessions/${id}/events`, {
      signal: controller.signal,
    })
    expect(r.headers.get("content-type")).toBe("text/event-stream")
    const reader = r.body!.getReader()
    const decoder = new TextDecoder()
    let text = ""
    const until = async (pattern: RegExp) => {
      while (!pattern.test(text)) {
        const { value, done } = await reader.read()
        if (done) throw new Error(`stream ended before ${pattern}`)
        text += decoder.decode(value)
      }
    }
    await until(/event: state/)
    expect(text).toMatch(/id: 1\nevent: item\ndata: .*"hello"/)
    h.askPermission(id, "req_1", "Bash", { command: "ls" })
    await until(/event: prompt/)
    expect(text).toMatch(/"needs_permission"/)
    controller.abort()
    await reader.cancel()
  })
})
