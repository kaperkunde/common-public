import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createKaido, type KaidoOptions } from "./client"
import { personReport } from "./report"
import { createFakeKaido } from "./testing"

const report = personReport({
  person: {
    kind: "account",
    id: "u1",
    email: "sam@example.org",
    emailConfirmed: true,
  },
  text: "PRIVATE WORDS",
})

const setup = (options: Partial<KaidoOptions> = {}) => {
  const fake = createFakeKaido()
  const log = vi.fn<(line: string) => void>()
  const kaido = createKaido({
    url: fake.url,
    key: fake.key,
    fetch: fake.fetch,
    log,
    ...options,
  })
  return { fake, log, kaido }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

const settle = async <T>(work: Promise<T>): Promise<T> => {
  await vi.runAllTimersAsync()
  return work
}

describe("createKaido", () => {
  it.each([
    [{ key: undefined }, 0],
    [{ key: "  " }, 0],
    [{ url: undefined }, 1],
    [{ url: "http://kaido.example" }, 1],
    [{ url: "http://localhost.evil.example" }, 1],
    [{ url: "ftp://localhost" }, 1],
    [{ url: "https://u:p@kaido.example" }, 1],
    [{ url: "https://kaido.example/?a=1" }, 1],
    [{ key: "kd_a\nb" }, 1],
  ])("is off with %j", async (options, lines) => {
    const { fake, kaido, log } = setup(options)
    expect(kaido.enabled).toBe(false)
    expect(await kaido.send(report)).toMatchObject({
      ok: false,
      code: "UNAVAILABLE",
    })
    expect(fake.requests).toHaveLength(0)
    expect(log).toHaveBeenCalledTimes(lines)
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/kd_|u:p/)
  })

  it("files a report, also under a path", async () => {
    const { fake, kaido, log } = setup({ url: "https://x.example/kaido/" })
    expect(await kaido.send(report)).toEqual({
      ok: true,
      id: "report-1",
      issue: 1,
      outcome: "new",
    })
    expect(fake.reports).toEqual([report])
    expect(log).not.toHaveBeenCalled()
  })

  it("tries again with the same key after a network error, a 429 and a 5xx", async () => {
    const { fake, kaido } = setup({ tries: 4 })
    fake.answerNext("network", { status: 429 }, { status: 503 })
    expect(await settle(kaido.send(report))).toMatchObject({ ok: true })
    expect(fake.requests.map((r) => r.status)).toEqual([0, 429, 503, 201])
    expect(new Set(fake.requests.map((r) => r.idempotencyKey)).size).toBe(1)
    await kaido.send(report)
    expect(fake.requests[4]!.idempotencyKey).not.toBe(
      fake.requests[0]!.idempotencyKey,
    )
    await kaido.send(report, { idempotencyKey: "mine" })
    expect(fake.requests[5]!.idempotencyKey).toBe("mine")
  })

  it("gives up after its tries, and logs neither key nor text", async () => {
    const { fake, kaido, log } = setup()
    fake.answerNext("network", "network", "network")
    const result = await settle(kaido.send(report))
    expect(result).toMatchObject({ ok: false, code: "UNAVAILABLE" })
    expect(fake.requests).toHaveLength(3)
    expect(log).toHaveBeenCalledTimes(1)
    expect(JSON.stringify([log.mock.calls, result])).not.toMatch(
      /kd_|PRIVATE|sam@/,
    )
  })

  it("waits as long as Kaido asks, but not past the deadline", async () => {
    const { fake, kaido } = setup()
    fake.answerNext({ status: 429, headers: { "retry-after": "4" } })
    const start = Date.now()
    expect(await settle(kaido.send(report))).toMatchObject({ ok: true })
    expect(Date.now() - start).toBe(4000)

    fake.reset()
    fake.answerNext({
      status: 503,
      headers: { "retry-after": new Date(Date.now() + 6000).toUTCString() },
    })
    expect(await settle(kaido.send(report))).toMatchObject({ ok: true })

    fake.reset()
    fake.answerNext({ status: 429, headers: { "retry-after": "60" } })
    expect(await kaido.send(report)).toMatchObject({
      ok: false,
      code: "RATE_LIMITED",
    })
    expect(fake.requests).toHaveLength(1)
  })

  it.each([
    [400, "INVALID"],
    [401, "UNAUTHORIZED"],
    [403, "FORBIDDEN"],
    [404, "NOT_FOUND"],
    [302, "UNAVAILABLE"],
    [204, "UNAVAILABLE"],
  ])("does not try again after a %i", async (status, code) => {
    const { fake, kaido } = setup()
    fake.answerNext({ status, headers: { location: "https://evil.example" } })
    expect(await kaido.send(report)).toMatchObject({ ok: false, code })
    expect(fake.requests).toHaveLength(1)
  })

  describe("with logs", () => {
    const withLogs = { ...report, logs: [{ name: "app.log", text: "LOG" }] }

    it("says how many were stored", async () => {
      const { fake, kaido } = setup()
      expect(await kaido.send(withLogs)).toMatchObject({ ok: true, logs: 1 })
      expect(fake.reports).toEqual([withLogs])
    })

    it.each([400, 413])(
      "files without them when Kaido answers %i, as the same report",
      async (status) => {
        const { fake, kaido, log } = setup({ tries: 1 })
        fake.answerNext({ status })
        const sent = await kaido.send(withLogs)
        expect(sent).toMatchObject({ ok: true, issue: 1 })
        expect(sent).not.toHaveProperty("logs")
        expect(fake.reports).toEqual([report])
        expect(new Set(fake.requests.map((r) => r.idempotencyKey)).size).toBe(1)
        expect(log).toHaveBeenCalledTimes(1)
        expect(JSON.stringify(log.mock.calls)).not.toMatch(/LOG|PRIVATE|kd_/)
      },
    )

    it("gives up when the report itself is refused, and on a 403", async () => {
      const { fake, kaido } = setup()
      fake.answerNext({ status: 400 }, { status: 400 })
      expect(await kaido.send(withLogs)).toMatchObject({ code: "INVALID" })
      expect(fake.requests).toHaveLength(2)
      fake.answerNext({ status: 403 })
      expect(await kaido.send(withLogs)).toMatchObject({ code: "FORBIDDEN" })
      expect(fake.requests).toHaveLength(3)
    })
  })

  it("asks fetch not to follow a redirect", async () => {
    const doFetch = vi.fn<typeof fetch>(async () => new Response(null))
    const { kaido } = setup({ fetch: doFetch })
    await kaido.send(report)
    expect(doFetch.mock.calls[0]![1]).toMatchObject({ redirect: "manual" })
  })

  it("takes a 201 it cannot read as filed, and a 200 page as not", async () => {
    const page = (status: number) => async () =>
      new Response("<html>", { status })
    expect(await setup({ fetch: page(201) }).kaido.send(report)).toEqual({
      ok: true,
      id: null,
      issue: null,
      outcome: null,
    })
    expect(await setup({ fetch: page(200) }).kaido.send(report)).toMatchObject({
      ok: false,
    })
  })

  it("stops when the caller does", async () => {
    const { fake, kaido } = setup()
    fake.answerNext("network")
    const stop = new AbortController()
    const sending = kaido.send(report, { signal: stop.signal })
    await vi.advanceTimersByTimeAsync(10)
    stop.abort()
    expect(await sending).toMatchObject({ ok: false, code: "UNAVAILABLE" })
    expect(fake.requests).toHaveLength(1)
  })

  it("gives up on a Kaido that never answers", async () => {
    vi.useRealTimers()
    const hang: typeof fetch = (_, init) =>
      new Promise((_resolve, reject) =>
        init!.signal!.addEventListener("abort", () =>
          reject(init!.signal!.reason),
        ),
      )
    const { kaido, log } = setup({ fetch: hang, timeoutMs: 20, tries: 1 })
    expect(await kaido.send(report)).toMatchObject({ code: "UNAVAILABLE" })
    expect(log.mock.calls[0]![0]).toContain("TimeoutError")
  })

  it("names a visitor by a keyed hash", () => {
    const { kaido } = setup()
    const id = kaido.visitorId("192.0.2.1")
    expect(id).toMatch(/^[0-9a-f]{32}$/)
    expect(kaido.visitorId("192.0.2.1")).toBe(id)
    expect(setup({ key: "other" }).kaido.visitorId("192.0.2.1")).not.toBe(id)
  })
})

describe("over HTTP", () => {
  it("files with the stand-in listening, and follows no redirect", async () => {
    vi.useRealTimers()
    const fake = createFakeKaido()
    const server = await fake.listen()
    try {
      const { kaido } = setup({ url: server.url, fetch: undefined })
      expect(kaido.enabled).toBe(true)
      expect(await kaido.send(report)).toMatchObject({ ok: true, issue: 1 })
      expect(await (await fetch(`${server.url}/taken`)).json()).toEqual([
        report,
      ])
      fake.answerNext({ status: 307, headers: { location: server.url } })
      expect(await kaido.send(report)).toMatchObject({ ok: false })
      expect(fake.requests).toHaveLength(2)
    } finally {
      await server.close()
    }
  })
})
