import { describe, expect, it } from "vitest"

import {
  CAPABILITIES,
  capabilitiesOf,
  OPERATIONS,
  operationsFor,
  providerInfo,
} from "./capabilities"
import { coreOf } from "./conformance/contract"
import { fakeHarness } from "./conformance/fake"
import { environmentSpec } from "./environment"
import { BackendFailure, errorOf, markStarted, NotFound } from "./errors"
import { PROVIDERS } from "./providers"
import { ProviderInfoSchema } from "./schemas"
import { holdsSecret, redact } from "./secrets"
import { startSpec } from "./start"

describe("capabilities", () => {
  it("are read off the backend's members", () => {
    const { backend } = fakeHarness()
    expect(capabilitiesOf(coreOf(backend))).toEqual([])
    expect(
      capabilitiesOf({
        ...coreOf(backend),
        usage: { tokens: backend.usage!.tokens! },
      }),
    ).toEqual(["usage.tokens"])
    expect(
      capabilitiesOf({
        ...coreOf(backend),
        environments: { list: backend.environments!.list },
      }),
    ).toEqual(["environments"])
  })

  it("give each operation one HTTP route and one tool", () => {
    const routes = OPERATIONS.map((o) => `${o.http.method} ${o.http.path}`)
    expect(new Set(routes).size).toBe(routes.length)
    expect(new Set(OPERATIONS.map((o) => o.tool)).size).toBe(OPERATIONS.length)
    expect(operationsFor([]).every((o) => o.capability === null)).toBe(true)
  })

  it("are said by provider_info with the limits", () => {
    const { backend } = fakeHarness()
    expect(
      providerInfo({ ...coreOf(backend), limits: { extra_repos: 0 } }),
    ).toMatchObject({
      provider: "fake",
      capabilities: [],
      limits: { extra_repos: 0, task_chars: 64_000, message_chars: 64_000 },
    })
    expect(
      providerInfo({ ...backend, limits: { task_chars: 5000 } }).limits,
    ).toMatchObject({ task_chars: 5000, message_chars: 64_000 })
  })

  it("say in the limits whether environments hold repositories", () => {
    const { backend } = fakeHarness()
    const { list, create } = backend.environments!
    const most = (environments?: typeof backend.environments) =>
      providerInfo({
        ...coreOf(backend),
        ...(environments ? { environments } : {}),
      }).limits.environment_repos
    expect(most({ list, create: create!, repos: true })).toBe(10)
    expect(most({ list, create: create! })).toBe(0)
    expect(most()).toBe(0)
  })

  it("are read from a provider on a version without the newest limit", () => {
    const info = providerInfo(fakeHarness().backend)
    expect(ProviderInfoSchema.parse(info)).toEqual(info)
    const { environment_repos: _, ...limits } = info.limits
    expect(ProviderInfoSchema.parse({ ...info, limits }).limits).toEqual(limits)
  })

  it("of each known provider are known capabilities", () => {
    const known = new Set(capabilitiesOf(fakeHarness().backend))
    for (const p of PROVIDERS)
      for (const c of p.capabilities) expect(known, p.kind).toContain(c)
  })

  it("of each known provider are in CAPABILITIES' order, as describeProfile compares them", () => {
    for (const p of PROVIDERS)
      expect(p.capabilities, p.kind).toEqual(
        CAPABILITIES.filter((c) => p.capabilities.includes(c)),
      )
  })
})

describe("starts", () => {
  it("are checked before anything is sent", () => {
    const ok = { repo: "kaperkunde/pcp", task: " Fix it " }
    expect(startSpec(ok)).toEqual({
      repos: [{ repo: "kaperkunde/pcp", branch: "main" }],
      task: "Fix it",
      title: "Fix it",
    })
    expect(startSpec({ ...ok, providerDefaultBranch: true }).repos).toEqual([
      { repo: ok.repo },
    ])
    expect(
      startSpec({ ...ok, providerDefaultBranch: true, branch: "main" }).repos,
    ).toEqual([{ repo: ok.repo, branch: "main" }])
    expect(() => startSpec({ ...ok, task: " " })).toThrow(/task/)
    expect(() => startSpec({ ...ok, repo: "not a repo" })).toThrow(/repo/)
    expect(() => startSpec({ ...ok, branch: "-x" })).toThrow(/branch/)
    expect(() => startSpec({ ...ok, model: "a b" })).toThrow(/model/)
    expect(() => startSpec({ ...ok, environmentId: "x" })).toThrow(
      /environment_id/,
    )
  })

  it("say minimal only when it is asked for, and then without connectors", () => {
    const ok = { repo: "kaperkunde/pcp", task: "Go" }
    expect(startSpec({ ...ok, minimal: false })).toEqual(startSpec(ok))
    expect(startSpec({ ...ok, minimal: true })).toEqual({
      ...startSpec(ok),
      connectors: false,
      minimal: true,
    })
    expect(() => startSpec({ ...ok, minimal: true, connectors: true })).toThrow(
      expect.objectContaining({ code: "refused" }),
    )
  })

  it("go without a repository only where the provider takes that", () => {
    const refused = expect.objectContaining({ code: "refused" })
    expect(() => startSpec({ task: "Go" })).toThrow(refused)
    const none = { task: " Go ", optionalRepo: true }
    const spec = { repos: [], task: "Go", title: "Go" }
    expect(startSpec(none)).toEqual(spec)
    expect(startSpec({ ...none, providerDefaultBranch: true })).toEqual(spec)
    expect(() => startSpec({ ...none, task: " " })).toThrow(/task/)
    expect(() => startSpec({ ...none, branch: "main" })).toThrow(/branch/)
    expect(() => startSpec({ ...none, extraRepos: ["a/b"] })).toThrow(
      /extra_repos/,
    )
    expect(() => startSpec({ ...none, repo: "" })).toThrow(/repo/)
    expect(startSpec({ ...none, repo: "a/b" }).repos).toEqual([
      { repo: "a/b", branch: "main" },
    ])
  })

  it("take extra repositories without repeats, up to the provider's limit", () => {
    const spec = startSpec({
      repo: "kaperkunde/pcp",
      task: "Go",
      extraRepos: ["Kaperkunde/PCP", "kaperkunde/other", "kaperkunde/other"],
    })
    expect(spec.repos.map((r) => r.repo)).toEqual([
      "kaperkunde/pcp",
      "kaperkunde/other",
    ])
    expect(() =>
      startSpec({
        repo: "kaperkunde/pcp",
        task: "Go",
        extraRepos: ["kaperkunde/other"],
        maxExtraRepos: 0,
      }),
    ).toThrow(expect.objectContaining({ code: "unsupported" }))
  })
})

describe("environments", () => {
  it("are refused with a secret in the setup script, or named Default", () => {
    expect(() => environmentSpec({ name: "Default" })).toThrow(/Default/)
    expect(() =>
      environmentSpec({
        name: "Build",
        setupScript: `export TOKEN=ghp_${"a".repeat(36)}`,
      }),
    ).toThrow(/secret/)
    expect(environmentSpec({ name: "Build" })).toMatchObject({ name: "Build" })
  })

  it("hold repositories without repeats, and have none when none is asked for", () => {
    const repos = (...asked: string[]) =>
      environmentSpec({ name: "Build", repos: asked }).repos
    expect(repos("acme/App", "acme/app", "acme/lib")).toEqual([
      "acme/App",
      "acme/lib",
    ])
    expect(environmentSpec({ name: "Build", repos: [] })).toEqual(
      environmentSpec({ name: "Build" }),
    )
    expect(environmentSpec({ name: "Build" })).not.toHaveProperty("repos")
    expect(() => repos("https://github.com/acme/app")).toThrow(/owner\/name/)
    const many = Array.from({ length: 11 }, (_, i) => `acme/app-${i}`)
    expect(repos(...many.slice(1))).toHaveLength(10)
    expect(() => repos(...many)).toThrow(/at most 10/)
  })
})

describe("secrets", () => {
  it.each([
    `sk-ant-oat01-${"a".repeat(40)}`,
    `sk-proj-${"A1".repeat(20)}`,
    `ghp_${"a".repeat(36)}`,
    "Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345",
    "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg\n-----END PRIVATE KEY-----",
  ])("are seen in %s", (text) => {
    expect(holdsSecret(text)).toBe(true)
    expect(redact(`before ${text} after`)).not.toContain(text.slice(-20))
  })

  it.each(["echo hello", "kaperkunde/pcp", "Fix the failing test in src/a.ts"])(
    "are not seen in %s",
    (text) => expect(holdsSecret(text)).toBe(false),
  )
})

describe("errors", () => {
  it("are answered with their code; a fault is not", () => {
    expect(errorOf(new NotFound("No such session."))).toEqual({
      code: "not_found",
      message: "No such session.",
    })
    expect(errorOf(new Error("internals"))).toBeUndefined()
  })

  it("of a start that may have made a session say so first", () => {
    expect(
      errorOf(markStarted(new BackendFailure("It went quiet."), "s-1")),
    ).toEqual({
      code: "backend",
      message:
        "Session s-1 started (It went quiet.). Do not start it again: read it with session_status.",
    })
    expect(errorOf(markStarted(new Error("internals"), null))).toEqual({
      code: "backend",
      message:
        "A session may have started (it failed after that). Do not start it again: look for it in list_sessions.",
    })
  })
})
