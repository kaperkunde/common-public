import { describe, expect, it } from "vitest"
import {
  decide,
  matchesTrust,
  authRequest,
  npmIsNew,
  parseArgs,
  parseTrustCreated,
  parseTrustList,
  readNpmJson,
  redact,
  trustArgs,
} from "./npm-trust-logic.mjs"

const good = {
  provider: "github",
  repository: "kaperkunde/common-public",
  file: "release.yml",
}

describe("npmIsNew", () => {
  it("compares versions", () => {
    expect(npmIsNew("11.21.1")).toBe(true)
    expect(npmIsNew("11.15.0")).toBe(true)
    expect(npmIsNew("12.0.0")).toBe(true)
    expect(npmIsNew("11.14.9")).toBe(false)
    expect(npmIsNew("10.9.0")).toBe(false)
    expect(npmIsNew("nonsense")).toBe(false)
  })
})

describe("parseTrustList", () => {
  it("reads an array, a wrapped array and an empty one", () => {
    expect(
      parseTrustList(JSON.stringify([{ ...good, type: "github" }])),
    ).toEqual({
      ok: true,
      entries: [
        {
          provider: "github",
          repository: good.repository,
          file: good.file,
          environment: undefined,
        },
      ],
    })
    expect(
      parseTrustList(JSON.stringify({ trusts: [{ ...good, type: "github" }] }))
        .ok,
    ).toBe(true)
    expect(parseTrustList("[]")).toEqual({ ok: true, entries: [] })
    expect(parseTrustList("{}")).toEqual({ ok: true, entries: [] })
  })
  it("refuses what it cannot read", () => {
    expect(parseTrustList("").ok).toBe(false)
    expect(parseTrustList("No trusted publishers").ok).toBe(false)
    expect(parseTrustList('{"hello": 1}').ok).toBe(false)
    expect(parseTrustList("[1]").ok).toBe(false)
  })
})

describe("matchesTrust", () => {
  it("wants repo, file and no environment", () => {
    expect(matchesTrust({ ...good })).toBe(true)
    expect(
      matchesTrust({ ...good, file: ".github/workflows/release.yml" }),
    ).toBe(true)
    expect(
      matchesTrust({ ...good, repository: "Kaperkunde/Common-Public" }),
    ).toBe(true)
    expect(matchesTrust({ ...good, environment: "prod" })).toBe(false)
    expect(matchesTrust({ ...good, file: "ci.yml" })).toBe(false)
    expect(matchesTrust({ ...good, repository: "kaperkunde/other" })).toBe(
      false,
    )
    expect(matchesTrust({ ...good, provider: "gitlab" })).toBe(false)
  })
})

describe("decide", () => {
  const list = (entries) => ({ ok: true, entries })
  it("asks for a first publish when the package is missing", () => {
    expect(decide({ exists: false }).action).toBe("first-publish")
  })
  it("adds when there is no trust", () => {
    expect(decide({ exists: true, list: list([]) }).action).toBe("add")
  })
  it("leaves a matching trust", () => {
    expect(decide({ exists: true, list: list([good]) }).action).toBe("ok")
  })
  it("leaves a different trust and says so", () => {
    expect(
      decide({ exists: true, list: list([{ ...good, file: "ci.yml" }]) })
        .action,
    ).toBe("differs")
    expect(
      decide({
        exists: true,
        list: list([{ provider: "gitlab", repository: "a/b", file: "c.yml" }]),
      }).action,
    ).toBe("differs")
  })
  it("stops on an unclear answer", () => {
    expect(
      decide({ exists: true, list: { ok: false, reason: "not JSON" } }).action,
    ).toBe("unclear")
  })
})

describe("trustArgs", () => {
  it("names the package, repo and workflow, never an environment", () => {
    const args = trustArgs("@kaperkunde/x")
    expect(args).toEqual([
      "trust",
      "github",
      "@kaperkunde/x",
      "--repo",
      "kaperkunde/common-public",
      "--file",
      "release.yml",
      "--allow-publish",
      "--yes",
    ])
    expect(args).not.toContain("--env")
  })
})

describe("redact", () => {
  it("hides tokens", () => {
    expect(redact("token npm_abcdefghijklmnopqrstuvwxyz0123 here")).toBe(
      "token [redacted] here",
    )
    expect(redact("//r/:_authToken=secret")).toBe("//r/:_authToken=[redacted]")
  })
})

describe("parseArgs", () => {
  it("reads flags", () => {
    expect(
      parseArgs(["--dry-run", "--first-publish", "@kaperkunde/x"]),
    ).toEqual({
      dryRun: true,
      firstPublish: ["@kaperkunde/x"],
    })
    expect(parseArgs(["--first-publish"]).error).toBeTruthy()
    expect(parseArgs(["--nope"]).error).toBeTruthy()
  })
})

describe("npm notices around the JSON", () => {
  const notice =
    "npm notice Security: tokens that bypass 2FA are enabled for this account\n"
  it("reads the list past a notice line", () => {
    const list = JSON.stringify([{ ...good, type: "github" }])
    expect(parseTrustList(`${notice}${list}\n`).ok).toBe(true)
    expect(parseTrustList(`${list}\n${notice}`).ok).toBe(true)
    expect(parseTrustList(`${notice}[]\n`)).toEqual({ ok: true, entries: [] })
  })
  it("reads JSON preceded by other text", () => {
    expect(readNpmJson('hello\n{"a": 1}')).toEqual({
      ok: true,
      data: { a: 1 },
    })
    expect(readNpmJson(notice).ok).toBe(false)
  })
})

describe("authRequest", () => {
  const eotp = JSON.stringify({
    error: {
      code: "EOTP",
      summary: "This operation requires a one-time password.",
      authUrl: "https://www.npmjs.com/auth/cli/abc",
      doneUrl: "https://registry.npmjs.org/-/v1/done?authId=abc",
    },
  })
  it("finds the address in the EOTP answer, with or without a notice", () => {
    expect(authRequest(eotp)).toEqual({
      authUrl: "https://www.npmjs.com/auth/cli/abc",
    })
    expect(authRequest(`npm notice hi\n${eotp}\n`)?.authUrl).toContain("abc")
    expect(authRequest("", eotp)?.authUrl).toContain("abc")
  })
  it("is undefined for anything else", () => {
    expect(authRequest("[]")).toBeUndefined()
    expect(authRequest('{"error":{"code":"E404"}}')).toBeUndefined()
    expect(authRequest("")).toBeUndefined()
  })
  it("keeps an EOTP answer from reading as a list", () => {
    expect(parseTrustList(eotp)).toEqual({
      ok: false,
      reason: "needs a one-time password",
    })
  })
})

describe("parseTrustCreated", () => {
  const out =
    "Trust configuration created successfully for @kaperkunde/ai with the following settings: type: github, id: 4f1c-22, file: release.yml, repository: kaperkunde/common-public, permissions: publish, stage publish"
  it("reads the success text", () => {
    expect(parseTrustCreated(out)).toEqual({
      ok: true,
      name: "@kaperkunde/ai",
      type: "github",
      id: "4f1c-22",
      file: "release.yml",
      repository: "kaperkunde/common-public",
    })
  })
  it("reads it across lines and past a notice", () => {
    const multi = `npm notice x\n${out.replace(/, /g, "\n")}`
    expect(parseTrustCreated(multi)).toMatchObject({
      ok: true,
      file: "release.yml",
      repository: "kaperkunde/common-public",
    })
  })
  it("refuses anything else", () => {
    expect(parseTrustCreated("").ok).toBe(false)
    expect(parseTrustCreated("EOTP").ok).toBe(false)
  })
})
