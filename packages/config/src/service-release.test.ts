import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, dirname, join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { parse } from "yaml"

import {
  type Exec,
  ServiceReleaseError,
  main,
  pinServiceDefinition,
  releaseService,
} from "./service-release"

const REPO = "registry.example/acme/notes-mcp"
const COMMIT = "c0ffee1".padEnd(40, "0")
const digest = (byte: string) => `sha256:${byte.repeat(32)}`
const OLD = digest("0d")
const IMAGE = digest("a1")
const DEFINITION = digest("b2")

const YAML = `# About the file in the repository.
pcp_format: 4
version: 1
name: Notes
description: "Keeps notes. image: not this one"
# Change it with each release.
image: ${REPO}@${OLD}
source: ${REPO}:latest
env:
  # indented, so it stays
  - name: TOKEN
    image: nor this one
`

const file = () => {
  const path = join(
    mkdtempSync(join(tmpdir(), "kk-service-")),
    "pcp-service.yaml",
  )
  writeFileSync(path, YAML)
  return path
}

/** A registry with the image pushed, and docker as far as the release uses it. */
const registry = (
  options: {
    single?: boolean
    prints?: (yaml: string) => string
    checkFails?: boolean
    newDigests?: boolean
    /** How often each image's lookup fails before it succeeds, and with what. */
    late?: { times: number; error: (image: string) => string }
    /** How often a moved tag's lookup still gives the old digest. */
    stale?: number
  } = {},
) => {
  const tags: Record<string, string> = {
    [`${REPO}:sha-${COMMIT}`]: IMAGE,
    [`${REPO}:latest`]: OLD,
    [`${REPO}:pcp-service`]: OLD,
  }
  const calls: { line: string; env?: Record<string, string> }[] = []
  let built = { dockerfile: "", yaml: "" }
  let work = ""
  const lookups: Record<string, number> = {}
  const stale: Record<string, { digest?: string; times: number }> = {}
  const run: Exec = (command, args, { env } = {}) => {
    const line = [command, ...args].join(" ")
    calls.push({ line, env })
    const last = args.at(-1)!
    if (line.startsWith("docker buildx imagetools inspect")) {
      lookups[last] = (lookups[last] ?? 0) + 1
      if (options.late && lookups[last] <= options.late.times) {
        throw new ServiceReleaseError(options.late.error(last))
      }
      const before = stale[last]
      const found = last.includes("@")
        ? last.split("@")[1]
        : before && before.times-- > 0
          ? before.digest
          : tags[last]
      if (!found) throw new ServiceReleaseError(`no ${last}`)
      const platform = { os: "linux", architecture: "amd64" }
      return JSON.stringify(
        options.single
          ? { manifest: { digest: found }, image: platform }
          : {
              manifest: {
                digest: found,
                manifests: [
                  { platform },
                  {
                    platform: {
                      os: "linux",
                      architecture: "arm",
                      variant: "v7",
                    },
                  },
                  { platform: { os: "unknown", architecture: "unknown" } },
                ],
              },
              image: { "linux/amd64": platform },
            },
      )
    }
    if (line.startsWith("docker buildx build")) {
      work = dirname(last)
      built = {
        dockerfile: readFileSync(args[args.indexOf("--file") + 1]!, "utf8"),
        yaml: readFileSync(join(last, "definition.yaml"), "utf8"),
      }
      tags[args[args.indexOf("--tag") + 1]!] = DEFINITION
      return ""
    }
    if (line.startsWith("docker run")) {
      expect(last).toBe(`${REPO}@${DEFINITION}`)
      return (options.prints ?? ((yaml) => yaml))(built.yaml)
    }
    if (line.startsWith("docker buildx imagetools create")) {
      const tag = args[args.indexOf("--tag") + 1]!
      stale[tag] = { digest: tags[tag], times: options.stale ?? 0 }
      tags[tag] = options.newDigests ? digest("ee") : last.split("@")[1]!
      return ""
    }
    if (command === "sh") {
      expect(readFileSync(env!.SERVICE_DEFINITION!, "utf8")).toBe(built.yaml)
      if (options.checkFails) throw new ServiceReleaseError("sh failed (1)")
      return ""
    }
    throw new Error(`unexpected: ${line}`)
  }
  return {
    run,
    tags,
    calls,
    lookups,
    built: () => built,
    work: () => work,
    line: (start: string) => calls.find((call) => call.line.startsWith(start)),
  }
}

describe("pinServiceDefinition", () => {
  it("replaces the image alone and drops the comments about the file", () => {
    const image = `${REPO}@${IMAGE}`
    const pinned = pinServiceDefinition(YAML, image)
    expect(parse(pinned)).toEqual({ ...parse(YAML), image })
    expect(pinned).not.toMatch(/^#/m)
    expect(pinned).toContain("  # indented, so it stays")
    expect(pinServiceDefinition(YAML.replace(/\n/g, "\r\n"), image)).toBe(
      pinned,
    )
  })

  it("takes nothing but an image pinned by a real digest", () => {
    for (const bad of [
      "",
      REPO,
      `${REPO}:latest`,
      `${REPO}:latest@${IMAGE}`,
      `${REPO}@${IMAGE.slice(0, -1)}`,
      `${REPO}@${digest("00")}`,
      `${REPO}@${IMAGE}\nsource: other`,
      `registry.example/Acme/notes@${IMAGE}`,
    ]) {
      expect(() => pinServiceDefinition(YAML, bad), bad).toThrow(
        ServiceReleaseError,
      )
    }
    expect(
      pinServiceDefinition(YAML, `localhost:5000/notes@${IMAGE}`),
    ).toContain(`image: localhost:5000/notes@${IMAGE}`)
  })

  it("refuses a definition with no image or with two", () => {
    const image = `${REPO}@${IMAGE}`
    expect(() => pinServiceDefinition("name: x\n", image)).toThrow(/it has 0/)
    expect(() => pinServiceDefinition("image: a\nimage: b\n", image)).toThrow(
      /it has 2/,
    )
  })
})

describe("releaseService", () => {
  const release = (
    docker: ReturnType<typeof registry>,
    options: Partial<Parameters<typeof releaseService>[0]> = {},
  ) =>
    releaseService({
      image: `${REPO}:sha-${COMMIT}`,
      commit: COMMIT,
      definition: file(),
      run: docker.run,
      ...options,
    })

  it("publishes the pinned definition for every platform, then moves the tags", () => {
    const docker = registry()
    expect(release(docker, { tags: ["latest", "main"] })).toEqual({
      image: `${REPO}@${IMAGE}`,
      definition: `${REPO}@${DEFINITION}`,
      definitionRef: `${REPO}:pcp-service-sha-${COMMIT}`,
    })
    expect(parse(docker.built().yaml).image).toBe(`${REPO}@${IMAGE}`)
    expect(docker.built().dockerfile).toContain(`FROM ${REPO}@${IMAGE}\n`)
    expect(docker.line("docker buildx build")!.line).toContain(
      "--platform linux/amd64,linux/arm/v7 ",
    )
    expect(docker.tags).toMatchObject({
      [`${REPO}:latest`]: IMAGE,
      [`${REPO}:main`]: IMAGE,
      [`${REPO}:pcp-service`]: DEFINITION,
    })
    const moves = docker.calls.filter((c) => c.line.includes(" create "))
    expect(moves.at(-1)!.line).toContain(`${REPO}:pcp-service `)
    expect(existsSync(docker.work())).toBe(false)
  })

  it("takes an image of one platform, and one given by digest", () => {
    const docker = registry({ single: true })
    release(docker, { image: `${REPO}@${IMAGE}` })
    expect(docker.line("docker buildx build")!.line).toContain(
      "--platform linux/amd64 ",
    )
    expect(docker.tags[`${REPO}:latest`]).toBe(IMAGE)
  })

  it("reads back and checks without the job's sign-in", () => {
    const docker = registry()
    release(docker, { check: "test/install.sh" })
    const check = docker.line("sh -c test/install.sh")!
    expect(check.env!.SERVICE_IMAGE).toBe(`${REPO}@${IMAGE}`)
    for (const call of [check, docker.line("docker run")!]) {
      expect(call.env!.DOCKER_CONFIG).toContain("anonymous")
    }
    expect(docker.line("docker buildx build")!.env).toBeUndefined()
  })

  it("moves no tag when the published definition or the check is wrong", () => {
    for (const options of [
      { prints: () => YAML },
      { prints: () => "" },
      { checkFails: true },
    ]) {
      const docker = registry(options)
      expect(() => release(docker, { check: "true" })).toThrow(
        ServiceReleaseError,
      )
      expect(docker.tags[`${REPO}:latest`]).toBe(OLD)
      expect(docker.tags[`${REPO}:pcp-service`]).toBe(OLD)
      expect(existsSync(docker.work())).toBe(false)
    }
  })

  it("leaves the definition's tag alone when the image's tag got another digest", () => {
    const docker = registry({ newDigests: true })
    let waited = 0
    expect(() =>
      release(docker, { wait: (milliseconds) => (waited += milliseconds) }),
    ).toThrow(`${REPO}:latest is ${REPO}@${digest("ee")}, not ${REPO}@${IMAGE}`)
    expect(waited).toBe(30_000)
    expect(docker.tags[`${REPO}:pcp-service`]).toBe(OLD)
  })

  it("looks again while a moved tag still shows its old digest", () => {
    const docker = registry({ stale: 2 })
    const waits: number[] = []
    const lines: string[] = []
    release(docker, {
      wait: (milliseconds) => waits.push(milliseconds),
      log: (line) => lines.push(line),
    })
    expect(waits).toEqual([1_000, 2_000, 1_000, 2_000])
    expect(docker.lookups).toMatchObject({
      [`${REPO}:latest`]: 3,
      [`${REPO}:pcp-service`]: 3,
    })
    expect(lines).toContain(
      `The registry still shows ${REPO}:latest as ${OLD}; looking again in 1 s`,
    )
    // Each tag is moved once, however often it is looked up.
    expect(
      docker.calls.filter((c) => c.line.includes(" create ")),
    ).toHaveLength(2)
  })

  it("shares one bounded wait between a missing tag and an old digest", () => {
    const docker = registry({
      late: { times: 2, error: notFound },
      stale: Infinity,
    })
    const waits: number[] = []
    expect(() =>
      release(docker, { wait: (milliseconds) => waits.push(milliseconds) }),
    ).toThrow(`${REPO}:latest is ${REPO}@${OLD}, not ${REPO}@${IMAGE}`)
    // Two lookups before the move wait 1 s and 2 s each; the rest is the tag's.
    expect(waits.slice(4)).toEqual([1_000, 2_000, 4_000, 8_000, 15_000])
    expect(docker.tags[`${REPO}:pcp-service`]).toBe(OLD)
  })

  // As buildx words them, after what the command runner puts before them.
  const FAILED = "docker buildx imagetools inspect failed (1): ERROR: "
  const notFound = (image: string) => `${FAILED}${image}: not found`

  it("looks again for every image the registry does not show yet", () => {
    for (const error of [
      notFound,
      () =>
        `${FAILED}httpReadSeeker: failed open: content at https://${REPO}/manifests/${IMAGE} not found: not found\n`,
    ]) {
      const docker = registry({ late: { times: 2, error } })
      const waits: number[] = []
      const lines: string[] = []
      release(docker, {
        wait: (milliseconds) => waits.push(milliseconds),
        log: (line) => lines.push(line),
      })
      expect(docker.lookups).toEqual({
        [`${REPO}:sha-${COMMIT}`]: 3,
        [`${REPO}:pcp-service-sha-${COMMIT}`]: 3,
        [`${REPO}:latest`]: 3,
        [`${REPO}:pcp-service`]: 3,
      })
      expect(waits.slice(0, 2)).toEqual([1_000, 2_000])
      expect(lines[0]).toContain(`does not show ${REPO}:sha-${COMMIT} yet`)
      expect(docker.tags[`${REPO}:pcp-service`]).toBe(DEFINITION)
    }
  })

  it("gives up on an image that stays away, with what the registry said", () => {
    const docker = registry({ late: { times: Infinity, error: notFound } })
    let waited = 0
    expect(() =>
      release(docker, { wait: (milliseconds) => (waited += milliseconds) }),
    ).toThrow(notFound(`${REPO}:sha-${COMMIT}`))
    expect(waited).toBe(30_000)
    expect(docker.line("docker buildx build")).toBeUndefined()
  })

  it("does not look again after any other error", () => {
    for (const error of [
      "unexpected status from HEAD request to https://registry.example: 403 Forbidden",
      "unexpected status from HEAD request to https://registry.example: 500 Internal Server Error",
      'exec: "docker-credential-x": executable file not found in $PATH',
    ]) {
      const docker = registry({
        late: { times: 1, error: () => FAILED + error },
      })
      const wait = vi.fn()
      expect(() => release(docker, { wait })).toThrow(error)
      expect(wait).not.toHaveBeenCalled()
      expect(docker.calls).toHaveLength(1)
    }
  })

  describe("with a real command", () => {
    afterEach(() => vi.unstubAllEnvs())

    it("reads from its error output that the image is not found", () => {
      const bin = join(mkdtempSync(join(tmpdir(), "kk-service-")), "bin")
      mkdirSync(bin)
      writeFileSync(
        join(bin, "docker"),
        '#!/bin/sh\nfor last; do :; done\necho "ERROR: $last: not found" >&2\nexit 1\n',
        { mode: 0o755 },
      )
      vi.stubEnv("PATH", `${bin}${delimiter}${process.env.PATH}`)
      const wait = vi.fn()
      expect(() => release(registry(), { run: undefined, wait })).toThrow(
        notFound(`${REPO}:sha-${COMMIT}`),
      )
      expect(wait).toHaveBeenCalledTimes(5)
    })
  })

  it("refuses bad input before it runs anything", () => {
    const docker = registry()
    for (const bad of [
      { image: REPO },
      { commit: "main" },
      { tags: ["a b"] },
      { tags: ["pcp-service"] },
      { definitionTag: "-x" },
      { definition: "/nowhere/pcp-service.yaml" },
    ]) {
      expect(() => release(docker, bad), JSON.stringify(bad)).toThrow(
        ServiceReleaseError,
      )
    }
    expect(docker.calls).toEqual([])
  })
})

describe("main", () => {
  const cli = (
    argv: string[],
    env: Record<string, string> = {},
    run = registry().run,
  ) => {
    const lines: string[] = []
    const code = main(argv, (line) => lines.push(line), env, run)
    return { code, output: lines.join("\n") }
  }

  it("releases with the workflow's commit and hands on what it published", () => {
    const definition = file()
    const output = join(dirname(definition), "output")
    const summary = join(dirname(definition), "summary")
    const { code } = cli(
      ["--image", `${REPO}:sha-${COMMIT}`, "--definition", definition],
      {
        GITHUB_SHA: COMMIT,
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: summary,
      },
    )
    expect(code).toBe(0)
    expect(readFileSync(output, "utf8")).toBe(
      `image=${REPO}@${IMAGE}\ndefinition=${REPO}@${DEFINITION}\n`,
    )
    expect(readFileSync(summary, "utf8")).toContain(
      `docker run --rm ${REPO}:pcp-service-sha-${COMMIT}`,
    )
  })

  it("answers 2 for wrong use, 1 for a release that failed, 0 for help", () => {
    expect(cli(["--help"]).code).toBe(0)
    expect(cli([]).code).toBe(2)
    expect(cli(["--nope", "x"]).output).toContain("Unknown option --nope")
    expect(cli(["--image"]).output).toContain("--image needs a value")
    const failed = cli(
      ["--image", `${REPO}:gone`, "--definition", file()],
      { GITHUB_SHA: COMMIT },
      registry().run,
    )
    expect(failed).toEqual({ code: 1, output: `error: no ${REPO}:gone` })
  })
})
