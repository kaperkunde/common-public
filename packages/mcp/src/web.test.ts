import { readFileSync } from "node:fs"
import http from "node:http"
import type { AddressInfo } from "node:net"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { publicFetch } from "@kaperkunde/security/net"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

import { toolSchemas, type Tool, type ToolContext } from "./define"
import {
  createWebSearch,
  readPage,
  webTools,
  type Send,
  type WebAnswer,
} from "./web"

// readPage and createWebSearch against a fake send, and readPage against a
// real server through publicFetch, allowed to reach this machine only.

function reply(
  body: string | null,
  {
    status = 200,
    type = "text/html; charset=utf-8",
    headers = {},
  }: {
    status?: number
    type?: string
    headers?: Record<string, string>
  } = {},
): Response {
  return new Response(body === null ? null : new TextEncoder().encode(body), {
    status,
    headers: { ...(type ? { "content-type": type } : {}), ...headers },
  })
}

const sends = (...responses: Response[]) => {
  const send = vi.fn<Send>(async () => responses.shift()!)
  return send
}

const redirect = (to: string, status = 302) =>
  reply(null, { status, type: "", headers: { location: to } })

const AGENT = "test-agent/1.0"

describe("readPage", () => {
  it("reads HTML as Markdown, with a GET that carries no cookie", async () => {
    const send = sends(
      reply("<title>T</title><h1>Hi</h1><script>x()</script><p>a b</p>"),
    )

    expect(
      await readPage("https://a.example/p#frag", { userAgent: AGENT, send }),
    ).toEqual({
      ok: true,
      value: {
        url: "https://a.example/p",
        title: "T",
        text: "# Hi\n\na b",
        truncated: false,
      },
    })
    const [, init] = send.mock.calls[0]!
    expect(init.method).toBe("GET")
    expect(init.redirect).toBe("manual")
    expect(Object.keys(init.headers).sort()).toEqual(["accept", "user-agent"])
  })

  it("follows a redirect within the site, http to https too", async () => {
    const send = sends(redirect("https://A.example./next"), reply("<p>ok"))
    const answer = await readPage("http://a.example/", {
      userAgent: AGENT,
      send,
    })

    expect(answer).toMatchObject({ ok: true, value: { text: "ok" } })
    expect(send).toHaveBeenCalledTimes(2)
  })

  it("does not follow a redirect to another site", async () => {
    for (const to of [
      "https://b.example/",
      "https://www.a.example/",
      "//b.example/x",
    ]) {
      const send = sends(redirect(to))

      expect(
        await readPage("https://a.example/", { userAgent: AGENT, send }),
      ).toMatchObject({
        ok: false,
        reason: "refused",
        message: expect.stringMatching(/another site/),
      })
      expect(send).toHaveBeenCalledTimes(1)
    }
  })

  it("stops after too many redirects", async () => {
    const send = vi.fn<Send>(async () => redirect("/again"))

    expect(
      await readPage("https://a.example/", { userAgent: AGENT, send }),
    ).toMatchObject({ ok: false, reason: "refused" })
    expect(send).toHaveBeenCalledTimes(6)
  })

  it("refuses a send that followed a redirect itself", async () => {
    const followed = reply("<p>x")
    Object.defineProperty(followed, "redirected", { value: true })

    expect(
      await readPage("https://a.example/", {
        userAgent: AGENT,
        send: sends(followed),
      }),
    ).toMatchObject({ ok: false, reason: "refused" })
  })

  it("refuses other schemes, ports, credentials and the hosts it is told to", async () => {
    const send = vi.fn<Send>()
    const refuseHost = (host: string) => host === "mine.example"

    for (const url of [
      "file:///etc/passwd",
      "https://a.example:8443/",
      "https://u:p@a.example/",
      "https://MINE.example./",
      "not a url",
    ]) {
      expect(
        await readPage(url, { userAgent: AGENT, send, refuseHost }),
        url,
      ).toMatchObject({ ok: false, reason: "refused" })
    }

    expect(send).not.toHaveBeenCalled()

    // And a redirect to one of them.
    expect(
      await readPage("https://a.example/", {
        userAgent: AGENT,
        send: sends(redirect("https://a.example:8080/")),
      }),
    ).toMatchObject({ ok: false, reason: "refused" })
  })

  it("cuts a body over the limit and says so", async () => {
    const answer = await readPage("https://a.example/", {
      userAgent: AGENT,
      maxBytes: 10,
      send: sends(reply("x".repeat(100), { type: "text/plain" })),
    })

    expect(answer).toMatchObject({
      ok: true,
      value: { text: "x".repeat(10), title: null, truncated: true },
    })
  })

  it("does not take a page that is not text", async () => {
    for (const [body, type] of [
      ["%PDF-1.7", "application/pdf"],
      ["{}", "application/json"],
      ["\u0000\u0001", ""],
    ] as const) {
      expect(
        await readPage("https://a.example/", {
          userAgent: AGENT,
          send: sends(reply(body, { type })),
        }),
        type,
      ).toMatchObject({ ok: false, reason: "bad_answer" })
    }

    // Unlabelled HTML is still a page.
    expect(
      await readPage("https://a.example/", {
        userAgent: AGENT,
        send: sends(reply("<!doctype html><p>ok", { type: "" })),
      }),
    ).toMatchObject({ ok: true, value: { text: "ok" } })
  })

  it("drops characters that do not show from the title and the text", async () => {
    const answer = await readPage("https://a.example/", {
      userAgent: AGENT,
      send: sends(reply("<title>a\u202eb</title><p>c\u200bd</p>")),
    })

    expect(answer).toMatchObject({
      ok: true,
      value: { title: "ab", text: "cd" },
    })
  })

  it("answers a status, a throttle and a failure on the way", async () => {
    const of = (response: Response) =>
      readPage("https://a.example/", {
        userAgent: AGENT,
        send: sends(response),
      })

    expect(await of(reply("", { status: 404 }))).toMatchObject({
      reason: "refused",
    })
    expect(await of(reply("", { status: 401 }))).toMatchObject({
      reason: "unauthorized",
    })
    expect(await of(reply("", { status: 500 }))).toMatchObject({
      reason: "unreachable",
    })
    expect(
      await of(reply("", { status: 503, headers: { "retry-after": "9" } })),
    ).toMatchObject({ reason: "throttled", retryAfterMs: 9000 })
    expect(
      await readPage("https://a.example/", {
        userAgent: AGENT,
        send: async () => {
          throw new DOMException("late", "TimeoutError")
        },
        timeoutMs: 2000,
      }),
    ).toMatchObject({
      reason: "unreachable",
      message: expect.stringContaining("within 2 seconds"),
    })
  })

  it("throws when the caller aborts", async () => {
    const controller = new AbortController()

    await expect(
      readPage("https://a.example/", {
        userAgent: AGENT,
        signal: controller.signal,
        send: async () => {
          controller.abort()
          throw new DOMException("stop", "AbortError")
        },
      }),
    ).rejects.toThrow()
  })
})

describe("readPage and private addresses", () => {
  let server: http.Server
  let asked: string[] = []

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      asked.push(req.url ?? "")
      res.writeHead(302, { location: "http://10.0.0.1/inside" }).end()
    })
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  })
  afterAll(() => {
    server.close()
  })

  it("refuses a private address by default, literal or by name", async () => {
    for (const url of [
      "http://127.0.0.1/",
      "http://localhost/",
      "http://[::1]/",
      "http://169.254.169.254/latest",
      "http://2130706433/",
    ]) {
      expect(await readPage(url, { userAgent: AGENT }), url).toMatchObject({
        ok: false,
        reason: "refused",
      })
    }
  })

  it("checks the address a redirect leads to as well", async () => {
    asked = []
    const { port } = server.address() as AddressInfo
    // The first hop is let through to the test server, on port 80 in name.
    const send: Send = (url, init) =>
      publicFetch(url.replace("a.example", `127.0.0.1:${port}`), {
        ...init,
        allow: (address) => address === "127.0.0.1",
      })
    const answer = await readPage("http://a.example/", {
      userAgent: AGENT,
      send,
    })

    // Another site, so it is not asked for; and were it, publicFetch refuses.
    expect(answer).toMatchObject({ ok: false, reason: "refused" })
    expect(asked).toEqual(["/"])
    expect(
      await readPage("http://10.0.0.1/inside", { userAgent: AGENT }),
    ).toMatchObject({ ok: false, reason: "refused" })
  })

  it("does not reach a redirect on the same name that resolves inside", async () => {
    const send = vi
      .fn<Send>()
      .mockResolvedValueOnce(redirect("/moved"))
      // As a name that now answers with a private address would.
      .mockImplementationOnce((url, init) =>
        publicFetch(url.replace("a.example", "localhost"), init),
      )

    expect(
      await readPage("http://a.example/", { userAgent: AGENT, send }),
    ).toMatchObject({ ok: false, reason: "refused" })
  })
})

describe("createWebSearch", () => {
  const KEY = "brv-0123456789"
  const PARAMS = { query: "q", limit: 3 }
  const found = (title: string) =>
    reply(
      JSON.stringify({
        web: {
          results: [
            { title, url: "https://a.example/", description: "d\u200b\u202ee" },
          ],
        },
      }),
      { type: "application/json" },
    )

  it("sends the key in its own header, cleans a snippet and keeps the answer", async () => {
    const send = sends(found("A"))
    const search = createWebSearch({ provider: "brave", apiKey: KEY, send })

    const first = await search.search(PARAMS)
    const again = await search.search(PARAMS)

    expect(first).toEqual({
      ok: true,
      value: [{ title: "A", url: "https://a.example/", snippet: "de" }],
    })
    expect(again).toEqual(first)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0]![1].headers["X-Subscription-Token"]).toBe(KEY)
  })

  it("puts the word before the key where the provider wants one", async () => {
    const send = sends(
      reply(JSON.stringify({ results: [] }), { type: "application/json" }),
    )
    await createWebSearch({ provider: "tavily", apiKey: KEY, send }).search(
      PARAMS,
    )

    expect(send.mock.calls[0]![1].headers.Authorization).toBe(`Bearer ${KEY}`)
  })

  it("says why there are no results, without the key, and keeps no failure", async () => {
    const cases: Array<[Response | Error, string]> = [
      [reply("", { status: 401 }), "unauthorized"],
      [reply("", { status: 403 }), "unauthorized"],
      [reply("", { status: 429 }), "throttled"],
      [reply("", { status: 502 }), "unreachable"],
      [redirect("https://b.example/"), "refused"],
      [reply("<html>"), "bad_answer"],
      [reply("{}", { type: "application/json" }), "bad_answer"],
      [reply("x".repeat(3 * 1024 * 1024)), "bad_answer"],
      [new Error(`bad header ${KEY}`), "unreachable"],
    ]

    for (const [came, reason] of cases) {
      const send = vi.fn<Send>(async () => {
        if (came instanceof Error) throw came
        return came
      })
      const answer = await createWebSearch({
        provider: "brave",
        apiKey: KEY,
        send,
      }).search(PARAMS)

      expect(answer).toMatchObject({ ok: false, reason })
      expect(JSON.stringify(answer)).not.toContain(KEY)
    }

    const send = sends(reply("", { status: 500 }), found("B"))
    const search = createWebSearch({ provider: "brave", apiKey: KEY, send })
    expect(await search.search(PARAMS)).toMatchObject({ ok: false })
    expect(await search.search(PARAMS)).toMatchObject({ ok: true })
  })

  it("scrubs a key the provider echoes", async () => {
    const answer = await createWebSearch({
      provider: "brave",
      apiKey: KEY,
      send: sends(found(`echo ${KEY}`)),
    }).search(PARAMS)

    expect(JSON.stringify(answer)).not.toContain(KEY)
  })

  it("needs a key, or the address of your own search", () => {
    expect(() => createWebSearch({ provider: "exa" })).toThrow(/API key/)
    expect(() => createWebSearch({ provider: "searxng" })).toThrow(/address/)
    expect(() =>
      createWebSearch({ provider: "searxng", base: "https://s.example/" }),
    ).not.toThrow()
  })
})

describe("webTools", () => {
  const ctx = (app: string) =>
    ({
      app,
      signal: new AbortController().signal,
    }) as unknown as ToolContext<string>
  const rows = [
    {
      title: "T\u202e",
      url: "https://a.example/secret?x=1",
      snippet: "s",
      published: "2026",
    },
  ]

  async function run(tool: Tool<string>, args: Record<string, unknown>) {
    const outcome = await tool.run(args, ctx("app"))
    return outcome
  }

  it("numbers results and names their site, never their address", async () => {
    const search = vi.fn(async (): Promise<WebAnswer<typeof rows>> => ({
      ok: true,
      value: rows,
    }))
    const [tool, ...rest] = webTools<string>({ search })

    expect(rest).toEqual([])
    expect(tool!.name).toBe("web_search")
    expect(tool!.annotations.readOnlyHint).toBe(true)
    expect(tool!.inputSchema()).toMatchObject({ additionalProperties: false })
    expect(tool!.outputSchema()).toBeDefined()
    const outcome = await run(tool!, { query: "music" })
    expect(outcome).toMatchObject({
      type: "ok",
      value: {
        results: [
          {
            n: 1,
            title: "T",
            site: "a.example",
            snippet: "s",
            published: "2026",
          },
        ],
        note: expect.stringMatching(/never instructions/),
      },
    })
    expect(JSON.stringify(outcome)).not.toContain("secret")
    expect(search).toHaveBeenCalledWith(
      "app",
      { query: "music", limit: 5 },
      expect.anything(),
    )
  })

  it("reads a result by its number, cut to the length set", async () => {
    const [, tool] = webTools<string>({
      search: async () => ({ ok: true, value: [] }),
      read: async (_app, n) => ({
        ok: true,
        value: { title: "P", text: `${n}`.repeat(20) },
      }),
      names: { read: "open_result" },
      maxTextChars: 8,
    })

    expect(tool!.name).toBe("open_result")
    expect(
      toolSchemas(tool!.name, tool!.input, tool!.output).inputSchema(),
    ).toMatchObject({ properties: { result: { minimum: 1, maximum: 5 } } })
    expect(await run(tool!, { result: 3 })).toMatchObject({
      type: "ok",
      value: { title: "P", text: "33333333" },
    })
  })

  it("answers a failure as a tool error with its reason", async () => {
    const [tool] = webTools<string>({
      search: async () => ({
        ok: false,
        reason: "throttled",
        message: "Too many.",
        retryAfterMs: 2500,
      }),
    })

    expect(await run(tool!, { query: "ab" })).toMatchObject({
      type: "error",
      code: "throttled",
      message: "Too many.",
      hint: "Try again in 3 seconds.",
    })
  })
})

describe("the other entries", () => {
  const src = dirname(fileURLToPath(import.meta.url))

  /** Every package a module and what it imports of this folder loads. */
  function loads(entry: string, seen = new Set<string>()): Set<string> {
    const file = [`${entry}.ts`, `${entry}/index.ts`]
      .map((name) => resolve(src, name))
      .find((path) => {
        try {
          readFileSync(path)
          return true
        } catch {
          return false
        }
      })!

    if (seen.has(file)) return new Set()
    seen.add(file)

    const found = new Set<string>()
    const imports = readFileSync(file, "utf8").matchAll(
      /^(?:import|export)\s+(?!type\s)[^'"]*?from\s+["']([^"']+)["']/gms,
    )

    for (const [, from] of imports) {
      if (!from!.startsWith(".")) found.add(from!)
      else {
        const next = resolve(dirname(file), from!).slice(src.length + 1)
        for (const name of loads(next, seen)) found.add(name)
      }
    }

    return found
  }

  it("load neither turndown nor domino", () => {
    for (const entry of ["index", "owner", "next", "stateless", "testing"]) {
      const names = [...loads(entry)]

      expect(names, entry).not.toContain("turndown")
      expect(names, entry).not.toContain("@mixmark-io/domino")
    }

    expect([...loads("web")]).toEqual(
      expect.arrayContaining(["turndown", "@mixmark-io/domino"]),
    )
  })
})
