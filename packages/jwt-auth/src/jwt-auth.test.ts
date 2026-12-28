import { generateKeyPairSync, verify, type KeyObject } from "node:crypto"
import { inspect } from "node:util"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  appStoreConnectAuth,
  createJwtAuth,
  createJwtBearerGrant,
  createTokenSource,
  githubAppAuth,
  githubInstallationAuth,
  signJwt,
  type AccessToken,
  type HttpOptions,
} from "./index"

const pkcs8 = (key: KeyObject) =>
  key.export({ type: "pkcs8", format: "pem" }).toString()
const ec = generateKeyPairSync("ec", { namedCurve: "P-256" })
const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 })
const ecKey = pkcs8(ec.privateKey)
const rsaKey = pkcs8(rsa.privateKey)

const NOW = Date.parse("2026-01-02T03:04:05Z")
const SECONDS = NOW / 1000

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW })
})
afterEach(() => {
  vi.useRealTimers()
})

const read = (jwt: string) => {
  const [header, payload] = jwt
    .split(".")
    .slice(0, 2)
    .map((part) => JSON.parse(Buffer.from(part, "base64url").toString()))
  return { header, payload }
}

const isSignedBy = (jwt: string, key: KeyObject) => {
  const end = jwt.lastIndexOf(".")
  return verify(
    "sha256",
    Buffer.from(jwt.slice(0, end)),
    { key, dsaEncoding: "ieee-p1363" },
    Buffer.from(jwt.slice(end + 1), "base64url"),
  )
}

const tokenOf = async (answer: Promise<{ ok: boolean }>) => {
  const result = (await answer) as { ok: boolean } & AccessToken
  expect(result.ok).toBe(true)
  return result.token
}

/** Answers each request with the next of `answers`, the last one for good. */
const server = (...answers: (() => Response | Promise<Response>)[]) =>
  vi.fn<NonNullable<HttpOptions["fetch"]>>(async () =>
    (answers.length > 1 ? answers.shift()! : answers[0]!)(),
  )
const json = (body: unknown, init?: ResponseInit) => () =>
  Response.json(body, init)

describe("signJwt", () => {
  it("signs ES256 with the key id and all claims", () => {
    const signed = signJwt({
      algorithm: "ES256",
      privateKey: ecKey,
      keyId: "K1",
      issuer: "me",
      subject: "you",
      audience: ["a", "b"],
      lifetimeSeconds: 100,
      backdateSeconds: 10,
      claims: { extra: { deep: 1 }, iss: "other", exp: 1 },
    })
    if (!signed.ok) throw new Error(signed.message)
    expect(read(signed.token)).toEqual({
      header: { alg: "ES256", typ: "JWT", kid: "K1" },
      payload: {
        extra: { deep: 1 },
        iss: "me",
        sub: "you",
        aud: ["a", "b"],
        iat: SECONDS - 10,
        exp: SECONDS + 90,
      },
    })
    expect(signed.expiresAt).toBe(NOW + 90_000)
    expect(isSignedBy(signed.token, ec.publicKey)).toBe(true)
  })

  it("signs RS256, also with a PKCS#1 key, and leaves out what is not set", () => {
    const signed = signJwt({
      algorithm: "RS256",
      privateKey: rsa.privateKey
        .export({ type: "pkcs1", format: "pem" })
        .toString(),
    })
    if (!signed.ok) throw new Error(signed.message)
    expect(read(signed.token)).toEqual({
      header: { alg: "RS256", typ: "JWT" },
      payload: { iat: SECONDS, exp: SECONDS + 600 },
    })
    expect(isSignedBy(signed.token, rsa.publicKey)).toBe(true)
  })

  it("returns a key that does not fit, without a word of it", () => {
    const p384 = generateKeyPairSync("ec", { namedCurve: "P-384" })
    const short = generateKeyPairSync("rsa", { modulusLength: 1024 })
    for (const [algorithm, privateKey] of [
      ["ES256", rsaKey],
      ["ES256", pkcs8(p384.privateKey)],
      ["RS256", ecKey],
      ["RS256", pkcs8(short.privateKey)],
      ["RS256", ""],
      ["ES256", ecKey.slice(0, 90)],
      ["ES256", "not-a-key-but-secret"],
    ] as const) {
      const signed = signJwt({ algorithm, privateKey })
      expect(signed).toMatchObject({
        ok: false,
        code: "INVALID",
        field: "privateKey",
      })
      expect(JSON.stringify(signed)).not.toMatch(/BEGIN|secret/)
    }
  })

  it("returns an empty setting and a lifetime that cannot be", () => {
    const base = { algorithm: "ES256", privateKey: ecKey } as const
    for (const [field, value] of [
      ["keyId", ""],
      ["issuer", ""],
      ["subject", ""],
      ["audience", ""],
      ["lifetimeSeconds", 0],
      ["lifetimeSeconds", 1.5],
      ["backdateSeconds", -1],
    ] as const)
      expect(signJwt({ ...base, [field]: value })).toMatchObject({
        ok: false,
        code: "INVALID",
        field,
      })
    expect(
      signJwt({ ...base, lifetimeSeconds: 60, backdateSeconds: 60 }),
    ).toMatchObject({ ok: false, field: "lifetimeSeconds" })
  })
})

describe("a token source", () => {
  const source = (
    lifeMs: number | null,
    options?: { renewBeforeSeconds?: number },
  ) => {
    let count = 0
    const obtain = vi.fn(async () => ({
      ok: true as const,
      token: `t${++count}`,
      expiresAt: lifeMs === null ? null : Date.now() + lifeMs,
    }))
    return { obtain, ...createTokenSource(obtain, options) }
  }

  it("reuses a token until shortly before its end", async () => {
    const { token } = source(600_000)
    expect(await tokenOf(token())).toBe("t1")
    vi.setSystemTime(NOW + 539_999)
    expect(await tokenOf(token())).toBe("t1")
    vi.setSystemTime(NOW + 540_000)
    expect(await tokenOf(token())).toBe("t2")
  })

  it("replaces it earlier when told, but not before half its life", async () => {
    const early = source(600_000, { renewBeforeSeconds: 120 })
    await early.token()
    vi.setSystemTime(NOW + 480_000)
    expect(await tokenOf(early.token())).toBe("t2")

    vi.setSystemTime(NOW)
    const short = source(20_000)
    await short.token()
    vi.setSystemTime(NOW + 9_999)
    expect(await tokenOf(short.token())).toBe("t1")
    vi.setSystemTime(NOW + 10_000)
    expect(await tokenOf(short.token())).toBe("t2")
  })

  it("shares one request between calls at the same time", async () => {
    const { obtain, token } = source(600_000)
    const tokens = await Promise.all([
      tokenOf(token()),
      tokenOf(token()),
      tokenOf(token({ fresh: true })),
    ])
    expect(tokens).toEqual(["t1", "t1", "t1"])
    expect(obtain).toHaveBeenCalledTimes(1)
  })

  it("does not keep a token without an end", async () => {
    const { token } = source(null)
    await token()
    expect(await tokenOf(token())).toBe("t2")
  })

  it("uses the old one to its end while the API is away, not when refused", async () => {
    let answer: "ok" | "UNAVAILABLE" | "UNAUTHORIZED" = "ok"
    const { token } = createTokenSource(async () =>
      answer === "ok"
        ? { ok: true, token: "old", expiresAt: NOW + 600_000 }
        : { ok: false, code: answer, message: "no" },
    )
    await token()
    vi.setSystemTime(NOW + 550_000)
    answer = "UNAUTHORIZED"
    expect(await token()).toMatchObject({ code: "UNAUTHORIZED" })
    answer = "UNAVAILABLE"
    expect(await tokenOf(token())).toBe("old")
    vi.setSystemTime(NOW + 600_000)
    expect(await token()).toMatchObject({ code: "UNAVAILABLE" })
  })

  it("never gives a token again that was asked to be replaced", async () => {
    let up = true
    const { token } = createTokenSource(async () =>
      up
        ? { ok: true, token: "refused", expiresAt: NOW + 600_000 }
        : { ok: false, code: "UNAVAILABLE", message: "no" },
    )
    await token()
    up = false
    expect(await token({ fresh: true })).toMatchObject({ ok: false })
    expect(await token()).toMatchObject({ ok: false })
  })

  it("goes on after obtaining threw", async () => {
    let broken = true
    const { token } = createTokenSource(async () => {
      if (broken) throw new Error("bug")
      return { ok: true, token: "t", expiresAt: null }
    })
    await expect(token()).rejects.toThrow("bug")
    broken = false
    expect(await tokenOf(token())).toBe("t")
  })

  it("shows neither key nor token when it is logged", async () => {
    const auth = createJwtAuth({ algorithm: "ES256", privateKey: ecKey })
    const token = await tokenOf(auth.token())
    const shown = inspect(auth, { depth: null, showHidden: true })
    expect(shown).not.toContain("PRIVATE KEY")
    expect(shown).not.toContain(token)
  })
})

describe("createJwtBearerGrant", () => {
  const grant = (
    fetch: HttpOptions["fetch"],
    more: Partial<Parameters<typeof createJwtBearerGrant>[0]> = {},
  ) =>
    createJwtBearerGrant({
      algorithm: "RS256",
      privateKey: rsaKey,
      issuer: "robot",
      tokenUrl: "https://auth.example/token",
      fetch,
      ...more,
    })

  it("trades the JWT for an access token and keeps that", async () => {
    const fetch = server(
      json({ access_token: "at", token_type: "Bearer", expires_in: 3600 }),
    )
    const auth = grant(fetch, { claims: { scope: "read" } })
    expect(await auth.token()).toEqual({
      ok: true,
      token: "at",
      expiresAt: NOW + 3_600_000,
    })
    await auth.token()
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe("https://auth.example/token")
    expect(init).toMatchObject({ method: "POST", redirect: "manual" })
    const form = new URLSearchParams(init.body as string)
    expect([...form.keys()]).toEqual(["grant_type", "assertion"])
    expect(form.get("grant_type")).toBe(
      "urn:ietf:params:oauth:grant-type:jwt-bearer",
    )
    const assertion = form.get("assertion")!
    expect(isSignedBy(assertion, rsa.publicKey)).toBe(true)
    expect(read(assertion).payload).toMatchObject({
      iss: "robot",
      aud: "https://auth.example/token",
      scope: "read",
    })
  })

  it("sends a scope and another audience when given", async () => {
    const fetch = server(json({ access_token: "at" }))
    await grant(fetch, { scope: "a b", audience: "https://aud" }).token()
    const form = new URLSearchParams(fetch.mock.calls[0]![1].body as string)
    expect(form.get("scope")).toBe("a b")
    expect(read(form.get("assertion")!).payload.aud).toBe("https://aud")
  })

  it("returns a refusal by kind, with only a known error code", async () => {
    for (const [status, body, headers, code, message] of [
      [400, { error: "invalid_grant" }, {}, "UNAUTHORIZED", /invalid_grant/],
      [400, { error: "invalid_scope" }, {}, "INVALID", /invalid_scope/],
      [401, {}, {}, "UNAUTHORIZED", /401/],
      [403, {}, {}, "FORBIDDEN", /403/],
      [403, {}, { "retry-after": "9" }, "RATE_LIMITED", /403/],
      [404, {}, {}, "NOT_FOUND", /404/],
      [429, {}, {}, "RATE_LIMITED", /429/],
      [302, {}, { location: "https://evil.example" }, "UNAVAILABLE", /302/],
      [500, {}, {}, "UNAVAILABLE", /500/],
    ] as const) {
      const answer = await grant(
        server(
          json(
            { error: "echo-secret", error_description: "echo-secret", ...body },
            { status, headers },
          ),
        ),
      ).token()
      expect(answer).toMatchObject({
        ok: false,
        code,
        message: expect.stringMatching(message),
      })
      expect(JSON.stringify(answer)).not.toContain("echo-secret")
    }
  })

  it("returns an answer without a usable token", async () => {
    for (const body of [
      null,
      {},
      { access_token: 1 },
      { access_token: "" },
      { access_token: "with\nnewline" },
      { access_token: "at", token_type: "DPoP" },
    ]) {
      const answer = await grant(server(json(body))).token()
      expect(answer).toMatchObject({ ok: false, code: "UNAVAILABLE" })
      expect(JSON.stringify(answer)).not.toContain("newline")
    }
    expect(
      await grant(server(() => new Response("<html>"))).token(),
    ).toMatchObject({ code: "UNAVAILABLE" })
  })

  it("leaves out what fetch threw, and logs nothing", async () => {
    const logs = (["log", "info", "warn", "error", "debug"] as const).map(
      (name) => vi.spyOn(console, name).mockImplementation(() => {}),
    )
    const answer = await grant(async (_url, init) => {
      throw new Error(`could not send ${String(init.body)}`)
    }).token()
    expect(answer).toEqual({
      ok: false,
      code: "UNAVAILABLE",
      message: "The address to get a token from did not answer.",
    })
    for (const log of logs) {
      expect(log).not.toHaveBeenCalled()
      log.mockRestore()
    }
  })

  it("sends the JWT over https only, or to this machine", async () => {
    const fetch = server(json({ access_token: "at" }))
    for (const tokenUrl of [
      "http://auth.example/token",
      "https://user:pass@auth.example/token",
      "ftp://auth.example",
      "nothing",
    ])
      expect(await grant(fetch, { tokenUrl }).token()).toMatchObject({
        code: "INVALID",
      })
    expect(fetch).not.toHaveBeenCalled()
    const local = grant(fetch, { tokenUrl: "http://127.0.0.1:9/token" })
    expect(await tokenOf(local.token())).toBe("at")
  })

  it("asks nobody when the key is wrong", async () => {
    const fetch = server(json({}))
    expect(await grant(fetch, { privateKey: "x" }).token()).toMatchObject({
      field: "privateKey",
    })
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe("appStoreConnectAuth", () => {
  it("makes a team key's token, within Apple's 20 minutes", async () => {
    const jwt = await tokenOf(
      appStoreConnectAuth({
        keyId: "K1",
        issuerId: "team",
        privateKey: ecKey,
        scope: ["GET /v1/apps"],
      }).token(),
    )
    expect(isSignedBy(jwt, ec.publicKey)).toBe(true)
    expect(read(jwt)).toEqual({
      header: { alg: "ES256", typ: "JWT", kid: "K1" },
      payload: {
        iss: "team",
        aud: "appstoreconnect-v1",
        iat: SECONDS - 60,
        exp: SECONDS + 840,
        scope: ["GET /v1/apps"],
      },
    })
  })

  it("makes an individual key's token, with a subject and no issuer", async () => {
    const jwt = await tokenOf(
      appStoreConnectAuth({
        keyId: "K1",
        individual: true,
        privateKey: ecKey,
      }).token(),
    )
    expect(read(jwt).payload).toEqual({
      sub: "user",
      aud: "appstoreconnect-v1",
      iat: SECONDS - 60,
      exp: SECONDS + 840,
    })
  })

  it("returns a missing issuer", async () => {
    for (const issuerId of ["", undefined as unknown as string])
      expect(
        await appStoreConnectAuth({
          keyId: "K1",
          issuerId,
          privateKey: ecKey,
        }).token(),
      ).toMatchObject({ ok: false, field: "issuer" })
  })
})

describe("GitHub Apps", () => {
  const app = { appId: "Iv1.abc", privateKey: rsaKey }

  it("makes the App's own token, at most 10 minutes ahead", async () => {
    const jwt = await tokenOf(githubAppAuth(app).token())
    expect(isSignedBy(jwt, rsa.publicKey)).toBe(true)
    expect(read(jwt)).toEqual({
      header: { alg: "RS256", typ: "JWT" },
      payload: { iss: "Iv1.abc", iat: SECONDS - 60, exp: SECONDS + 540 },
    })
  })

  it("trades it for an installation's token", async () => {
    const fetch = server(
      json(
        { token: "ghs_1", expires_at: "2026-01-02T04:04:05Z" },
        { status: 201 },
      ),
    )
    const auth = githubInstallationAuth({
      ...app,
      installationId: 42,
      apiUrl: "https://git.example/api/v3/",
      repositories: ["one"],
      permissions: { contents: "read" },
      fetch,
    })
    expect(await auth.token()).toEqual({
      ok: true,
      token: "ghs_1",
      expiresAt: NOW + 3_600_000,
    })
    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe(
      "https://git.example/api/v3/app/installations/42/access_tokens",
    )
    expect(JSON.parse(init.body as string)).toEqual({
      repositories: ["one"],
      permissions: { contents: "read" },
    })
    const { authorization } = init.headers as Record<string, string>
    expect(isSignedBy(authorization!.slice(7), rsa.publicKey)).toBe(true)
  })

  it("asks github.com for all the installation has by default", async () => {
    const fetch = server(
      json({ token: "t", expires_at: "2026-01-02T04:04:05Z" }),
    )
    await githubInstallationAuth({ ...app, installationId: "7", fetch }).token()
    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe("https://api.github.com/app/installations/7/access_tokens")
    expect(init.body).toBe("{}")
  })
})
