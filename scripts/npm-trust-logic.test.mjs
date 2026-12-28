import { describe, expect, it } from "vitest"
import {
  decide,
  failedRelease,
  matchesTrust,
  authRequest,
  changesetNames,
  npmIsNew,
  parseArgs,
  parseTrustList,
  planNew,
  readNpmJson,
  redact,
  releaseWarning,
  releasedByTrust,
  toRevoke,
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
  const entry = {
    id: "4f1c-22",
    type: "github",
    file: good.file,
    repository: good.repository,
  }
  const print = (...entries) =>
    entries.map((e) => `\n${JSON.stringify(e, null, 2)}\n`).join("") + "\n"
  it("reads what npm prints: one object per trust, nothing for none", () => {
    expect(parseTrustList(print(entry))).toEqual({
      ok: true,
      entries: [
        { ...good, id: "4f1c-22", provider: "github", environment: undefined },
      ],
    })
    const two = parseTrustList(print(entry, { ...entry, id: "2" }))
    expect(two.entries.map((e) => e.id)).toEqual(["4f1c-22", "2"])
    expect(parseTrustList("")).toEqual({ ok: true, entries: [] })
  })
  it("reads an array too", () => {
    expect(parseTrustList(JSON.stringify([entry])).entries).toHaveLength(1)
    expect(parseTrustList("[]")).toEqual({ ok: true, entries: [] })
  })
  it("refuses what it cannot read", () => {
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

const byPerson = { _npmUser: { name: "someone" } }
const byTrust = {
  _npmUser: { name: "GitHub Actions", trustedPublisher: { id: "github" } },
}

describe("decide", () => {
  it("asks for a first publish when the package is missing", () => {
    expect(decide({ versions: undefined })).toBe("first-publish")
  })
  it("adds a trust for a waiting release until one has released", () => {
    const versions = { "0.1.0": byPerson }
    expect(decide({ version: "0.2.0", versions })).toBe("add")
    expect(decide({ version: "0.1.0", versions: {} })).toBe("add")
  })
  it("adds none when the version is out already, unless told", () => {
    const p = { version: "0.1.0", versions: { "0.1.0": byPerson } }
    expect(decide(p)).toBe("waits")
    expect(decide({ ...p, renew: true })).toBe("renew")
  })
  it("leaves a package alone once a trust has released it, unless told", () => {
    const versions = { "0.1.0": byPerson, "0.2.0": byTrust }
    expect(releasedByTrust(versions)).toBe(true)
    expect(decide({ version: "0.3.0", versions })).toBe("ok")
    expect(decide({ version: "0.3.0", versions, renew: true })).toBe("renew")
  })
})

describe("toRevoke", () => {
  const list = (...entries) => ({ ok: true, entries })
  it("names only the trusts for this workflow", () => {
    expect(
      toRevoke(
        list({ ...good, id: "1" }, { ...good, id: "2", file: "ci.yml" }),
      ),
    ).toEqual({ ids: ["1"] })
  })
  it("revokes nothing otherwise", () => {
    expect(toRevoke(list({ ...good, id: "2", file: "ci.yml" })).ids).toBe(
      undefined,
    )
    expect(toRevoke(list()).ids).toBeUndefined()
    expect(toRevoke({ ok: false, reason: "not JSON" }).note).toContain(
      "not JSON",
    )
  })
})

describe("releaseWarning", () => {
  const p = { name: "@kaperkunde/x", version: "0.2.0" }
  it("warns before a first release by trust", () => {
    expect(releaseWarning({ ...p, versions: { "0.1.0": byPerson } })).toContain(
      '"pnpm trust:setup"',
    )
    expect(releaseWarning({ ...p, versions: undefined })).toContain(
      "--first-publish @kaperkunde/x",
    )
  })
  it("is silent when the version is out or a trust has released", () => {
    expect(
      releaseWarning({ ...p, versions: { "0.2.0": byPerson } }),
    ).toBeUndefined()
    expect(
      releaseWarning({ ...p, versions: { "0.1.0": byTrust } }),
    ).toBeUndefined()
  })
})

describe("failedRelease", () => {
  const p = { name: "@kaperkunde/x", version: "0.2.0", tagged: false }
  it("says what npm knows about a package that did not go out", () => {
    expect(failedRelease({ ...p, versions: undefined })).toBe(
      "@kaperkunde/x@0.2.0: not published; npm does not have this package",
    )
    expect(failedRelease({ ...p, versions: { "0.1.0": byPerson } })).toContain(
      "no trusted publisher has ever released it",
    )
    expect(failedRelease({ ...p, versions: { "0.1.0": byTrust } })).toContain(
      "a trusted publisher has released it before",
    )
  })
  it("is silent when the version is out, also before npm shows it", () => {
    expect(
      failedRelease({ ...p, versions: { "0.2.0": byTrust } }),
    ).toBeUndefined()
    expect(
      failedRelease({ ...p, tagged: true, versions: { "0.1.0": byTrust } }),
    ).toBeUndefined()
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
      check: false,
      dryRun: true,
      firstPublish: ["@kaperkunde/x"],
      renew: [],
    })
    expect(parseArgs(["--check"]).check).toBe(true)
    expect(parseArgs(["--renew", "@kaperkunde/x"]).renew).toEqual([
      "@kaperkunde/x",
    ])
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
      doneUrl: "https://registry.npmjs.org/-/v1/done?authId=abc",
    })
    expect(authRequest(`npm notice hi\n${eotp}\n`)?.authUrl).toContain("abc")
    expect(authRequest("", eotp)?.authUrl).toContain("abc")
  })
  it("finds it after what npm trust github prints first", () => {
    const about = JSON.stringify({ package: "@kaperkunde/x" }, null, 2)
    const error = JSON.stringify(JSON.parse(eotp), null, 2)
    expect(authRequest(`${about}\n${error}\n`)?.authUrl).toContain("abc")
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

describe("planNew", () => {
  const name = "@kaperkunde/x"
  const changeset = `---\n"@kaperkunde/y": patch\n"${name}": minor\n---\n\nNew.\n`
  const p = {
    name,
    found: { name, version: "0.0.0" },
    changesets: [changeset],
    versions: undefined,
  }
  it("publishes a new package with a changeset or a version", () => {
    expect(planNew(p)).toEqual({ todo: "publish" })
    const found = { name, version: "0.1.0" }
    expect(planNew({ ...p, found, changesets: [] })).toEqual({
      todo: "publish",
    })
  })
  it("goes on with the trust when only the placeholder is there", () => {
    expect(planNew({ ...p, versions: { "0.0.0": {} } })).toEqual({
      todo: "trust",
    })
  })
  it("stops otherwise, and says why", () => {
    expect(planNew({ ...p, found: undefined }).stop).toContain("packages/")
    expect(planNew({ ...p, changesets: [] }).stop).toContain("changeset")
    expect(planNew({ ...p, versions: { "0.1.0": {} } }).stop).toContain(
      "trust:setup",
    )
  })
  it("reads only the names a changeset releases", () => {
    expect(changesetNames(changeset)).toEqual(["@kaperkunde/y", name])
    expect(changesetNames(`---\n"${name}": none\n---\n`)).toEqual([])
    expect(changesetNames(`---\n---\n\n"${name}": minor\n`)).toEqual([])
  })
})
