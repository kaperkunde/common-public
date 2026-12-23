import { betterAuth } from "better-auth"
import { type MemoryDB, memoryAdapter } from "better-auth/adapters/memory"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { mcpAuthPreset } from "./preset"

// The metadata documents come from here; everything else is Better Auth's own.
const fetchDocument = vi.hoisted(() =>
  vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(),
)
vi.mock("@better-auth/cimd/node", () => ({
  fetchClientMetadataResource: fetchDocument,
}))

const KNOWN = "https://client.example/oauth/metadata"
const CALLBACK = "https://client.example/callback"
const MINUTE = 60_000

const document = (clientId: string, cacheControl = "max-age=300") =>
  Response.json(
    { client_id: clientId, client_name: "Client", redirect_uris: [CALLBACK] },
    { headers: { "cache-control": cacheControl } },
  )

const notFound = () => new Response(null, { status: 404 })

function makeAuth() {
  const db: MemoryDB = {}
  for (const model of [
    "user",
    "session",
    "account",
    "verification",
    "jwks",
    "oauthClient",
    "oauthResource",
    "oauthClientResource",
    "oauthClientAssertion",
    "oauthRefreshToken",
    "oauthAccessToken",
    "oauthConsent",
  ])
    db[model] = []
  const auth = betterAuth({
    baseURL: "https://app.example",
    secret: "a-secret-only-this-test-uses-0123456789",
    database: memoryAdapter(db),
    logger: { disabled: true },
    ...mcpAuthPreset({
      urls: {
        issuer: "https://app.example/api/auth",
        resource: "https://app.example/mcp",
      },
      scopes: ["openid", "x:read"],
      rateLimited: false,
    }),
  })
  /** An anonymous authorize request; true when it got as far as the login page. */
  const authorize = async (clientId: string) => {
    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: CALLBACK,
      response_type: "code",
      scope: "x:read",
      state: "state",
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
    })
    const response = await auth.handler(
      new Request(`https://app.example/api/auth/oauth2/authorize?${query}`),
    )
    return new URL(
      response.headers.get("location") ?? "/refused",
      "https://app.example",
    ).pathname.endsWith("/login")
  }
  return { authorize, db }
}

const fetchesOf = (clientId: string) =>
  fetchDocument.mock.calls.filter(([url]) => url === clientId).length

describe("client metadata lookups", { timeout: 30_000 }, () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-01") })
  })
  afterEach(() => {
    vi.useRealTimers()
    fetchDocument.mockReset()
  })

  it("re-checks a stored client while unknown ones hold every slot", async () => {
    const { authorize } = makeAuth()
    const release: Array<() => void> = []
    fetchDocument.mockImplementation((url) =>
      url === KNOWN
        ? Promise.resolve(document(url))
        : new Promise((resolve) => release.push(() => resolve(notFound()))),
    )
    expect(await authorize(KNOWN)).toBe(true)
    vi.advanceTimersByTime(6 * MINUTE)

    const flood = Array.from({ length: 20 }, (_, i) =>
      authorize(`https://flood-${i}.example/client`),
    )
    await vi.waitFor(() => expect(release).toHaveLength(16))
    const before = fetchesOf(KNOWN)
    expect(await authorize(KNOWN)).toBe(true)
    expect(fetchesOf(KNOWN)).toBe(before + 1)

    for (const answer of release) answer()
    expect(await Promise.all(flood)).not.toContain(true)
  })

  it("re-checks a stored client once unknown ones used up the minute, which still limits them", async () => {
    const { authorize } = makeAuth()
    fetchDocument.mockImplementation(async (url) =>
      url === KNOWN ? document(url) : notFound(),
    )
    expect(await authorize(KNOWN)).toBe(true)
    vi.advanceTimersByTime(6 * MINUTE)

    // The known client's own origin included: these names are not stored.
    for (let i = 0; i < 31; i++)
      await authorize(`https://client.example/made-up-${i}`)
    for (let i = 0; i < 95; i++)
      await authorize(`https://flood-${i}.example/client`)
    const flooded = fetchDocument.mock.calls.filter(([url]) => url !== KNOWN)
    expect(flooded).toHaveLength(120)
    expect(await authorize(KNOWN)).toBe(true)
  })

  it("keeps stored clients of other origins out of a stored client's budget", async () => {
    const { authorize, db } = makeAuth()
    fetchDocument.mockImplementation(async (url) =>
      document(url, url === KNOWN ? undefined : "no-store"),
    )
    const others = Array.from(
      { length: 5 },
      (_, i) => `https://flood-${i}.example/client`,
    )
    for (const url of [KNOWN, ...others])
      expect(await authorize(url)).toBe(true)
    expect(db.oauthClient).toHaveLength(6)
    vi.advanceTimersByTime(6 * MINUTE)

    for (let i = 0; i < 25; i++) for (const url of others) await authorize(url)
    // More than the 120 one shared budget would hold.
    for (const url of others) expect(fetchesOf(url)).toBe(26)
    expect(await authorize(KNOWN)).toBe(true)
  })

  it("answers a stored client from the cache while its document is fresh", async () => {
    const { authorize } = makeAuth()
    fetchDocument.mockImplementation(async (url) => document(url))
    for (let i = 0; i < 10; i++) expect(await authorize(KNOWN)).toBe(true)
    // Once to store it, once for the stored clients' own cache.
    expect(fetchesOf(KNOWN)).toBe(2)
  })

  it("refuses a stored client whose document is gone", async () => {
    const { authorize } = makeAuth()
    fetchDocument.mockImplementation(async (url) => document(url))
    expect(await authorize(KNOWN)).toBe(true)
    vi.advanceTimersByTime(6 * MINUTE)
    fetchDocument.mockImplementation(async () => notFound())
    expect(await authorize(KNOWN)).toBe(false)
  })

  // What the real transport throws when hanging lookups hold its 16 slots, and
  // when a lookup is still waiting for a thread as the fetch times out.
  it.each(["ERR_CIMD_DNS_LOOKUP_LIMIT", "ERR_CIMD_DNS_LOOKUP_ABORTED"])(
    "uses a stored client for an hour after its last check on %s",
    async (code) => {
      const { authorize } = makeAuth()
      const busy = async () => {
        throw Object.assign(new TypeError("no lookup"), { code })
      }
      fetchDocument.mockImplementation(async (url) => document(url))
      expect(await authorize(KNOWN)).toBe(true)

      fetchDocument.mockImplementation(busy)
      vi.advanceTimersByTime(59 * MINUTE)
      expect(await authorize(KNOWN)).toBe(true)
      expect(await authorize("https://new.example/client")).toBe(false)
      vi.advanceTimersByTime(2 * MINUTE)
      expect(await authorize(KNOWN)).toBe(false)

      // Checked again, it has another hour.
      fetchDocument.mockImplementation(async (url) => document(url))
      expect(await authorize(KNOWN)).toBe(true)
      fetchDocument.mockImplementation(busy)
      vi.advanceTimersByTime(59 * MINUTE)
      expect(await authorize(KNOWN)).toBe(true)
    },
  )

  it("does not bring back a client whose document was found gone", async () => {
    const { authorize } = makeAuth()
    fetchDocument.mockImplementation(async (url) => document(url))
    expect(await authorize(KNOWN)).toBe(true)
    vi.advanceTimersByTime(6 * MINUTE)
    fetchDocument.mockImplementation(async () => notFound())
    expect(await authorize(KNOWN)).toBe(false)

    vi.advanceTimersByTime(MINUTE)
    fetchDocument.mockImplementation(async () => {
      throw Object.assign(new TypeError("no lookup"), {
        code: "ERR_CIMD_DNS_LOOKUP_LIMIT",
      })
    })
    expect(await authorize(KNOWN)).toBe(false)
  })
})
