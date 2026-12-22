import { describe, expect, it } from "vitest"

import {
  openAICompatibleEmbeddings,
  type OpenAICompatibleEmbeddingsOptions,
} from "./openai-compatible"

type Sent = {
  url: string
  init: RequestInit
  body: { input: string[] } & Record<string, unknown>
}

/** Vectors that say which text they belong to: [length, 0]. */
const answer = (input: string[]) =>
  Response.json({
    data: input
      .map((text, index) => ({ index, embedding: [text.length, 0] }))
      .reverse(),
    usage: { total_tokens: input.length },
  })

const setup = (
  options: Partial<OpenAICompatibleEmbeddingsOptions> = {},
  replies: Array<(sent: Sent) => Response | Promise<Response>> = [],
) => {
  const sent: Sent[] = []
  const slept: number[] = []
  let time = 1_000_000
  const provider = openAICompatibleEmbeddings({
    baseUrl: "https://models.example/v1/",
    apiKey: "key",
    model: "embed-small",
    now: () => time,
    sleep: async (ms) => {
      slept.push(ms)
      time += ms
    },
    random: () => 0,
    fetch: async (url, init) => {
      const request = {
        url: String(url),
        init: init!,
        body: JSON.parse(String(init!.body)) as Sent["body"],
      }
      sent.push(request)
      return (replies.shift() ?? (() => answer(request.body.input)))(request)
    },
    ...options,
  })
  return { provider, sent, slept }
}

const status = (code: number, headers?: Record<string, string>) => () =>
  new Response("secret detail", { status: code, headers })

describe("openAICompatibleEmbeddings", () => {
  it("sends OpenAI's shape and returns unit vectors in input order", async () => {
    const { provider, sent } = setup({
      dimensions: 2,
      headers: { "x-extra": "1" },
    })

    const result = await provider.embed(["ab", "abc"], { inputType: "query" })

    expect(sent[0]!.url).toBe("https://models.example/v1/embeddings")
    expect(sent[0]!.body).toEqual({
      model: "embed-small",
      input: ["ab", "abc"],
      dimensions: 2,
    })
    expect(sent[0]!.init.headers).toEqual({
      authorization: "Bearer key",
      "content-type": "application/json",
      "x-extra": "1",
    })
    expect(sent[0]!.init.redirect).toBe("error")
    expect(result).toEqual({
      ok: true,
      embeddings: [Float32Array.of(1, 0), Float32Array.of(1, 0)],
      usage: { tokens: 2, requests: 1 },
    })
  })

  it("keeps each vector with its text when answered out of order", async () => {
    const { provider } = setup({}, [
      () =>
        Response.json({
          data: [
            { index: 1, embedding: [0, 2] },
            { index: 0, embedding: [2, 0] },
          ],
        }),
    ])

    expect(await provider.embed(["a", "b"])).toMatchObject({
      embeddings: [Float32Array.of(1, 0), Float32Array.of(0, 1)],
    })
  })

  it("sends input_type only when asked, and no key it does not have", async () => {
    const { provider, sent } = setup({
      sendInputType: true,
      apiKey: undefined,
    })

    await provider.embed(["a"])
    await provider.embed(["a"], { inputType: "query" })

    expect(sent.map((s) => s.body.input_type)).toEqual(["document", "query"])
    expect(sent[0]!.init.headers).not.toHaveProperty("authorization")
  })

  it("batches, and sends a repeated text once", async () => {
    const { provider, sent } = setup({ maxBatchItems: 2 })

    const result = await provider.embed(["a", "b", "a", "c"])

    expect(sent.map((s) => s.body.input)).toEqual([["a", "b"], ["c"]])
    expect(result).toMatchObject({ usage: { tokens: 3, requests: 2 } })
    expect(result.ok && result.embeddings).toHaveLength(4)
  })

  it("serves cached vectors as copies", async () => {
    const { provider, sent } = setup({ cacheSize: 1 })

    const first = await provider.embed(["a"])
    if (first.ok) first.embeddings[0]![0] = 9
    const second = await provider.embed(["a"])
    await provider.embed(["b"])
    await provider.embed(["a"])

    expect(second).toMatchObject({ embeddings: [Float32Array.of(1, 0)] })
    expect(sent.map((s) => s.body.input)).toEqual([["a"], ["b"], ["a"]])
  })

  it("waits out a 429 as told and retries a 5xx", async () => {
    const { provider, sent, slept } = setup({}, [
      status(429, { "retry-after": "7" }),
      status(503),
    ])

    expect(await provider.embed(["a"])).toMatchObject({ ok: true })
    expect(sent).toHaveLength(3)
    expect(slept).toEqual([7_000, 2_000])
  })

  it("heeds a 5xx's Retry-After, and passes on one too long", async () => {
    const short = setup({}, [status(503, { "retry-after": "5" })])
    const long = setup({}, [status(503, { "retry-after": "120" })])

    expect(await short.provider.embed(["a"])).toMatchObject({ ok: true })
    expect(short.slept).toEqual([5_000])
    expect(await long.provider.embed(["a"])).toMatchObject({
      code: "UNAVAILABLE",
      retryAfterMs: 120_000,
    })
    expect(long.sent).toHaveLength(1)
  })

  it("does not call a passed deadline a rate limit", async () => {
    const { provider } = setup({ maxBatchItems: 1 })

    expect(await provider.embed(["a", "b"], { deadline: 0 })).toMatchObject({
      ok: true,
      usage: { requests: 2 },
    })
  })

  it("returns a rate limit that outlasts the wait, with what was used", async () => {
    const { provider } = setup({ maxBatchItems: 1 }, [
      (sent) => answer(sent.body.input),
      status(429, { "retry-after": "60" }),
    ])

    expect(await provider.embed(["a", "b"])).toMatchObject({
      ok: false,
      code: "RATE_LIMITED",
      status: 429,
      retryAfterMs: 60_000,
      usage: { tokens: 1, requests: 1 },
    })
  })

  it("stops retrying a 429 and a 5xx at maxRetries", async () => {
    const limited = setup({ maxRetries: 1 }, [status(429), status(429)])
    const down = setup({ maxRetries: 1 }, [status(500), status(500)])

    expect(await limited.provider.embed(["a"])).toMatchObject({
      code: "RATE_LIMITED",
    })
    expect(await down.provider.embed(["a"])).toMatchObject({
      code: "UNAVAILABLE",
      status: 500,
    })
    expect([limited.sent.length, down.sent.length]).toEqual([2, 2])
  })

  it.each([
    [400, "INVALID"],
    [401, "UNAUTHORIZED"],
    [403, "UNAUTHORIZED"],
  ])("returns %i at once as %s, without the body", async (code, expected) => {
    const { provider, sent } = setup({}, [status(code)])

    const result = await provider.embed(["a"])

    expect(result).toMatchObject({ ok: false, code: expected, status: code })
    expect(JSON.stringify(result)).not.toContain("secret")
    expect(sent).toHaveLength(1)
  })

  it.each([
    ["not JSON", () => new Response("<html>")],
    ["too few", () => Response.json({ data: [] })],
    [
      "the wrong length",
      () => Response.json({ data: [{ embedding: [1, 2, 3] }] }),
    ],
    ["not numbers", () => Response.json({ data: [{ embedding: ["a", "b"] }] })],
  ])("refuses an answer that is %s", async (_name, reply) => {
    const { provider } = setup({ dimensions: 2 }, [reply])

    expect(await provider.embed(["a"])).toMatchObject({
      ok: false,
      code: "UNAVAILABLE",
    })
  })

  it("retries a network failure, then throws it", async () => {
    const broken = () => {
      throw new TypeError("fetch failed")
    }
    const { provider, sent } = setup({}, [broken, broken, broken])

    await expect(provider.embed(["a"])).rejects.toThrow("fetch failed")
    expect(sent).toHaveLength(3)
  })

  it("throws an abort without retrying", async () => {
    const controller = new AbortController()
    const { provider, sent } = setup({}, [
      () => {
        controller.abort(new Error("stop"))
        throw new Error("aborted")
      },
    ])

    await expect(
      provider.embed(["a"], { signal: controller.signal }),
    ).rejects.toThrow("stop")
    expect(sent).toHaveLength(1)
  })

  it.each([
    ["a rate limit", status(429, { "retry-after": "30" })],
    ["a server error", status(503)],
  ])(
    "cuts the wait after %s short on abort",
    async (_name, reply) => {
      const controller = new AbortController()
      let sent = 0
      const provider = openAICompatibleEmbeddings({
        baseUrl: "https://models.example/v1",
        model: "embed-small",
        fetch: async () => {
          sent++
          setTimeout(() => controller.abort(new Error("stop")), 5)
          return reply()
        },
      })

      await expect(
        provider.embed(["a"], { signal: controller.signal }),
      ).rejects.toThrow("stop")
      expect(sent).toBe(1)
    },
    500,
  )

  it("asks nothing for no texts and refuses empty ones", async () => {
    const { provider, sent } = setup()

    expect(await provider.embed([])).toMatchObject({
      ok: true,
      embeddings: [],
    })
    expect(await provider.embed(["a", "  "])).toMatchObject({
      ok: false,
      code: "INVALID",
    })
    expect(sent).toHaveLength(0)
  })
})
