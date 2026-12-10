import { describe, expect, it } from "vitest"
import {
  decide,
  matchesTrust,
  npmIsNew,
  parseArgs,
  parseTrustList,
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
