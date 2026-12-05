import { createHmac, timingSafeEqual } from "node:crypto"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"

import { afterEach, describe, expect, it } from "vitest"

import { GhostStatsError, ghostStats, pipeToken, rowsOf } from "./index"

const KEY = "gs1_test_key"
const WORKSPACE = "ws_blog"
const SITE = "11111111-1111-4111-8111-111111111111"
const RANGE = { from: "2026-12-01", to: "2026-12-03" }

type Seen = { pipe: string; query: URLSearchParams; token: string }

/** A blog's stats API that checks the token the way CoolGhost's traffic-stats does. */
function fakeBlog(answers: Record<string, unknown> = {}) {
  const seen: Seen[] = []
  let status = 200
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://blog")
    const pipe = /\/pipes\/([a-z_0-9]+)\.json$/.exec(url.pathname)?.[1] ?? ""
    const token =
      /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1] ?? ""
    seen.push({ pipe, query: url.searchParams, token })
    const refuse = (code: number, error: string) => {
      res.writeHead(code, { "content-type": "application/json" })
      res.end(JSON.stringify({ error }))
    }
    const [h, p, s] = token.split(".")
    if (!h || !p || !s) return refuse(403, "Missing Bearer token")
    const header = JSON.parse(Buffer.from(h, "base64url").toString())
    if (header.alg !== "HS256") return refuse(403, "Invalid token")
    const expected = createHmac("sha256", KEY).update(`${h}.${p}`).digest()
    const given = Buffer.from(s, "base64url")
    if (given.length !== expected.length || !timingSafeEqual(given, expected))
      return refuse(403, "Invalid token")
    const payload = JSON.parse(Buffer.from(p, "base64url").toString())
    const now = Math.floor(Date.now() / 1000)
    if (payload.workspace_id !== WORKSPACE)
      return refuse(403, "Unknown workspace")
    if (typeof payload.exp !== "number" || payload.exp < now)
      return refuse(403, "Expired")
    if (payload.exp > now + 86_400) return refuse(403, "Token lasts too long")
    const scopes = payload.scopes as Array<{
      type: string
      resource: string
      fixed_params: { site_uuid: string }
    }>
    if (!scopes.some((x) => x.type === "PIPES:READ" && x.resource === pipe))
      return refuse(403, "Pipe not in token scope")
    if (
      new Set(scopes.map((x) => x.fixed_params.site_uuid)).size !== 1 ||
      scopes[0]!.fixed_params.site_uuid !== SITE
    )
      return refuse(403, "Token not valid for this site")
    if (status !== 200) return refuse(status, "nope")
    res.writeHead(200, { "content-type": "application/json" })
    res.end(JSON.stringify(answers[pipe] ?? { meta: [], data: [], rows: 0 }))
  })
  return {
    seen,
    setStatus: (s: number) => (status = s),
    async start() {
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
      return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  }
}

let blog: ReturnType<typeof fakeBlog> | undefined
afterEach(async () => {
  await blog?.close()
  blog = undefined
})

async function reader(answers?: Record<string, unknown>, key = KEY) {
  blog = fakeBlog(answers)
  const baseUrl = await blog.start()
  return ghostStats({ baseUrl, siteUuid: SITE, workspaceId: WORKSPACE, key })
}

const envelope = (data: unknown[]) => ({ meta: [], data, rows: data.length })

describe("pipeToken", () => {
  it("is HS256 over the workspace, an hour's expiry and one scope per pipe, all fixed to the site", () => {
    const token = pipeToken({
      key: KEY,
      workspaceId: WORKSPACE,
      siteUuid: SITE,
      nowSeconds: 1000,
    })
    const [h, p] = token.split(".")
    expect(JSON.parse(Buffer.from(h!, "base64url").toString())).toEqual({
      alg: "HS256",
      typ: "JWT",
    })
    const payload = JSON.parse(Buffer.from(p!, "base64url").toString())
    expect(payload.workspace_id).toBe(WORKSPACE)
    expect(payload.exp).toBe(4600)
    expect(payload.scopes).toHaveLength(5)
    for (const scope of payload.scopes) {
      expect(scope.type).toBe("PIPES:READ")
      expect(scope.fixed_params).toEqual({ site_uuid: SITE })
    }
  })
})

describe("ghostStats", () => {
  it("reads the five pipes with the token and the range", async () => {
    const stats = await reader({
      api_kpis: envelope([
        {
          date: "2026-12-01",
          visits: "10",
          pageviews: 14,
          bounce_rate: 0.4,
          avg_session_sec: 33.5,
        },
      ]),
      api_top_pages: envelope([
        { post_uuid: "p1", pathname: "/hello/", visits: "7" },
      ]),
      api_top_sources: envelope([{ source: "google", visits: 3 }]),
      api_top_locations: envelope([{ location: "NL", visits: 5 }]),
      api_top_devices: envelope([{ device: "mobile", visits: 2 }]),
    })
    expect(await stats.kpis(RANGE)).toEqual([
      {
        date: "2026-12-01",
        visits: 10,
        pageviews: 14,
        bounceRate: 0.4,
        avgSessionSec: 33.5,
      },
    ])
    expect(await stats.topPages(RANGE)).toEqual([
      { postUuid: "p1", pathname: "/hello/", visits: 7 },
    ])
    expect(await stats.topSources(RANGE)).toEqual([
      { source: "google", visits: 3 },
    ])
    expect(await stats.topLocations(RANGE)).toEqual([
      { location: "NL", visits: 5 },
    ])
    expect(await stats.topDevices(RANGE)).toEqual([
      { device: "mobile", visits: 2 },
    ])
    const first = blog!.seen[0]!
    expect(first.query.get("date_from")).toBe("2026-12-01")
    expect(first.query.get("date_to")).toBe("2026-12-03")
    expect(first.query.get("site_uuid")).toBe(SITE)
    expect(
      blog!.seen.find((s) => s.pipe === "api_top_pages")!.query.get("limit"),
    ).toBe("500")
    // One token is minted and reused.
    expect(new Set(blog!.seen.map((s) => s.token)).size).toBe(1)
  })

  it("is refused with the wrong key, and the error never holds the key or the token", async () => {
    const stats = await reader({}, "gs1_wrong")
    const error = await stats.kpis(RANGE).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(GhostStatsError)
    expect((error as GhostStatsError).status).toBe(403)
    expect((error as Error).message).not.toContain("gs1_wrong")
    expect((error as Error).message).not.toContain(blog!.seen[0]!.token)
  })

  it("cannot read another blog: the token is fixed to its own site", async () => {
    blog = fakeBlog()
    const baseUrl = await blog.start()
    const other = ghostStats({
      baseUrl,
      siteUuid: "22222222-2222-4222-8222-222222222222",
      workspaceId: WORKSPACE,
      key: KEY,
    })
    await expect(other.kpis(RANGE)).rejects.toThrow(/403/)
  })

  it("says a server error, an unreadable answer and a redirect plainly", async () => {
    const stats = await reader({
      api_kpis: "not an envelope",
      api_top_pages: { data: [1] },
    })
    await expect(stats.kpis(RANGE)).rejects.toThrow(/envelope/)
    await expect(stats.topPages(RANGE)).rejects.toThrow(/row/)
    blog!.setStatus(500)
    await expect(stats.topSources(RANGE)).rejects.toThrow(/500/)

    const redirecting = ghostStats({
      baseUrl: "http://blog.test",
      siteUuid: SITE,
      workspaceId: WORKSPACE,
      key: KEY,
      fetch: (async () =>
        new Response(null, {
          status: 302,
          headers: { location: "http://evil.test" },
        })) as unknown as typeof fetch,
    })
    await expect(redirecting.kpis(RANGE)).rejects.toThrow(/redirected/)
  })

  it("refuses a negative or non-numeric count", async () => {
    const stats = await reader({
      api_top_sources: envelope([{ source: "x", visits: -1 }]),
    })
    await expect(stats.topSources(RANGE)).rejects.toThrow(/bad visits/)
  })

  it("answers an empty device list for a blog that has no device pipe yet", async () => {
    const stats = await reader({})
    expect(await stats.topDevices(RANGE)).toEqual([])
  })
})

describe("rowsOf", () => {
  it("reads only an envelope", () => {
    expect(rowsOf({ data: [{ a: 1 }] })).toEqual([{ a: 1 }])
    expect(() => rowsOf(null)).toThrow()
    expect(() => rowsOf({ data: "x" })).toThrow()
  })
})
