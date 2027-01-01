import { execFileSync } from "node:child_process"
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

export class ServiceReleaseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ServiceReleaseError"
  }
}

const REPOSITORY =
  /^[a-z0-9][a-z0-9.-]*(?::[0-9]+)?(?:\/[a-z0-9]+(?:[._-]+[a-z0-9]+)*)+$/
const DIGEST = /^sha256:(?!0{64}$)[0-9a-f]{64}$/
const TAG = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/

/** `repository:tag` or `repository@sha256:…`, in its parts. */
const parseImage = (image: string) => {
  const at = image.indexOf("@")
  const colon = image.lastIndexOf(":")
  const split = at >= 0 ? at : colon > image.lastIndexOf("/") ? colon : -1
  const repository = split < 0 ? image : image.slice(0, split)
  const reference = split < 0 ? "" : image.slice(split + 1)
  if (
    !REPOSITORY.test(repository) ||
    !(at >= 0 ? DIGEST : TAG).test(reference)
  ) {
    throw new ServiceReleaseError(
      `Not an image as repository:tag or repository@sha256:digest, in lower case: "${image}"`,
    )
  }
  return { repository, digest: at >= 0 ? reference : undefined }
}

/**
 * The service definition with its image replaced by the one given, which must
 * be pinned by digest. Comments that start a line are left out: they are about
 * the file in the repository, not about the published copy.
 */
export const pinServiceDefinition = (
  definition: string,
  image: string,
): string => {
  if (!parseImage(image).digest) {
    throw new ServiceReleaseError(`Not an image pinned by digest: "${image}"`)
  }
  let images = 0
  const lines = definition
    .split(/\r?\n/)
    .filter((line) => !line.startsWith("#"))
    .map((line) => {
      if (!/^image:(\s|$)/.test(line)) return line
      images++
      return `image: ${image}`
    })
  if (images !== 1) {
    throw new ServiceReleaseError(
      `The service definition needs exactly one top-level image, it has ${images}`,
    )
  }
  return lines.join("\n")
}

/** Runs a command and gives its output; throws when it fails. */
export type Exec = (
  command: string,
  args: readonly string[],
  options?: {
    env?: Record<string, string>
    /** Show the output instead of returning it. */
    show?: boolean
    /** Put what a failing command says in the error's message instead of showing it. */
    quiet?: boolean
  },
) => string

const exec: Exec = (command, args, { env, show, quiet } = {}) => {
  try {
    return (
      execFileSync(command, args, {
        encoding: "utf8",
        env: { ...process.env, ...env },
        maxBuffer: 64 * 1024 * 1024,
        stdio: [
          "ignore",
          show ? "inherit" : "pipe",
          quiet ? "pipe" : "inherit",
        ],
      }) ?? ""
    )
  } catch (error) {
    const { status, code, stderr } = error as {
      status?: number
      code?: string
      stderr?: string | null
    }
    const said = stderr?.trim()
    throw new ServiceReleaseError(
      `${command} ${args.slice(0, 3).join(" ")} failed (${status ?? code})${said ? `: ${said}` : ""}`,
    )
  }
}

type Platform = { os?: string; architecture?: string; variant?: string }

type Wait = (milliseconds: number) => void

const sleep: Wait = (milliseconds) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds)
}

/** What the registry has for an image: its digest and the platforms it runs on. */
const readInspection = (image: string, output: string) => {
  const { manifest, image: config } = JSON.parse(output) as {
    manifest: { digest: string; manifests?: { platform?: Platform }[] }
    image?: Platform
  }
  if (!DIGEST.test(manifest.digest)) {
    throw new ServiceReleaseError(`The registry gives no digest for ${image}`)
  }
  const platforms = (
    manifest.manifests?.map((entry) => entry.platform) ?? [config]
  ).flatMap((platform) =>
    // "unknown" is an attestation, not something that runs.
    platform?.os && platform.architecture && platform.os !== "unknown"
      ? [
          [platform.os, platform.architecture, platform.variant]
            .filter(Boolean)
            .join("/"),
        ]
      : [],
  )
  if (platforms.length === 0) {
    throw new ServiceReleaseError(`${image} names no platform it runs on`)
  }
  return { digest: manifest.digest, platforms: [...new Set(platforms)] }
}

/** The waits between lookups of an image the registry does not show as it is yet: 30 seconds in all. */
const LOOKUP_WAITS = [1_000, 2_000, 4_000, 8_000, 15_000]

/**
 * Looks an image up. A registry can take a moment to show what it has just
 * accepted, so "not found" is asked again for a while, and so is a digest other
 * than `expected`. Any other error is final. Once the waits are used up it
 * throws or returns what the registry said last, so compare the digest.
 */
const lookUp = (
  run: Exec,
  image: string,
  wait: Wait,
  log: (line: string) => void,
  expected?: string,
): ReturnType<typeof readInspection> => {
  for (let attempt = 0; ; attempt++) {
    const pause = LOOKUP_WAITS[attempt]
    let problem: string
    try {
      const output = run(
        "docker",
        ["buildx", "imagetools", "inspect", "--format", "{{json .}}", image],
        { quiet: true },
      )
      const found = readInspection(image, output)
      if (!expected || found.digest === expected || pause === undefined) {
        return found
      }
      problem = `still shows ${image} as ${found.digest}`
    } catch (error) {
      // How buildx ends its message for a 404.
      const notFound =
        error instanceof Error && /: not found\s*$/.test(error.message)
      if (!notFound || pause === undefined) throw error
      problem = `does not show ${image} yet`
    }
    log(`The registry ${problem}; looking again in ${pause / 1_000} s`)
    wait(pause)
  }
}

export type ServiceReleaseOptions = {
  /** The pushed image: `repository:sha-<commit>` or `repository@sha256:<digest>`. */
  image: string
  /** The commit it was built from; names the definition's own tag. */
  commit: string
  /** The service definition. Default `docs/pcp-service.yaml`. */
  definition?: string
  /** The image's tags to move once the definition is checked. Default `latest`. */
  tags?: readonly string[]
  /** The definition's tag to move, and the start of its own tag. Default `pcp-service`. */
  definitionTag?: string
  /**
   * A shell command that must succeed before any tag moves. It gets the pinned
   * image as `SERVICE_IMAGE` and the published definition's file as
   * `SERVICE_DEFINITION`, and no sign-in to the registry.
   */
  check?: string
  log?: (line: string) => void
  /** Runs commands, for tests; default the real ones. */
  run?: Exec
  /** Waits between lookups, for tests; default really waits. */
  wait?: (milliseconds: number) => void
}

export type ServiceReleaseResult = {
  /** The released image, by digest. */
  image: string
  /** The image that prints its definition, by digest. */
  definition: string
  /** The definition's own tag, which later releases leave alone. */
  definitionRef: string
}

/**
 * Publishes a service definition pinned to an image that is already pushed,
 * as a small image that prints it, reads it back without a sign-in and only
 * then moves the tags people follow.
 */
export const releaseService = (
  options: ServiceReleaseOptions,
): ServiceReleaseResult => {
  const {
    commit,
    tags = ["latest"],
    definitionTag = "pcp-service",
    check,
    log = () => {},
    run = exec,
    wait = sleep,
  } = options
  const find = (image: string, expected?: string) =>
    lookUp(run, image, wait, log, expected)
  const { repository } = parseImage(options.image)
  const ownTag = `${definitionTag}-sha-${commit}`
  if (!/^[0-9a-f]{7,64}$/.test(commit)) {
    throw new ServiceReleaseError(`Not a commit: "${commit}"`)
  }
  for (const tag of [...tags, definitionTag, ownTag]) {
    if (!TAG.test(tag)) throw new ServiceReleaseError(`Not a tag: "${tag}"`)
  }
  if (tags.includes(definitionTag)) {
    throw new ServiceReleaseError(
      `"${definitionTag}" cannot be the tag of the image and of its definition`,
    )
  }
  const source = resolve(options.definition ?? "docs/pcp-service.yaml")
  let text: string
  try {
    text = readFileSync(source, "utf8")
  } catch {
    throw new ServiceReleaseError(`Cannot read ${source}`)
  }

  const { digest, platforms } = find(options.image)
  const image = `${repository}@${digest}`
  const pinned = pinServiceDefinition(text, image)
  const definitionRef = `${repository}:${ownTag}`

  const work = mkdtempSync(join(tmpdir(), "kk-service-release-"))
  try {
    const context = join(work, "context")
    const anonymous = { DOCKER_CONFIG: join(work, "anonymous") }
    mkdirSync(context)
    mkdirSync(anonymous.DOCKER_CONFIG)
    writeFileSync(join(context, "definition.yaml"), pinned)
    writeFileSync(
      join(work, "Dockerfile"),
      [
        `FROM ${image}`,
        "COPY --chmod=444 definition.yaml /pcp-service.yaml",
        "HEALTHCHECK NONE",
        // Resets the image's own CMD too.
        'ENTRYPOINT ["cat", "/pcp-service.yaml"]',
        "",
      ].join("\n"),
    )
    log(`Publishing ${definitionRef} for ${platforms.join(", ")}`)
    run(
      "docker",
      [
        "buildx",
        "build",
        "--push",
        "--provenance=false",
        "--sbom=false",
        "--platform",
        platforms.join(","),
        "--tag",
        definitionRef,
        "--file",
        join(work, "Dockerfile"),
        context,
      ],
      { show: true },
    )
    const definition = `${repository}@${find(definitionRef).digest}`

    // As an owner gets it: from the registry, without this job's sign-in.
    const published = run(
      "docker",
      ["run", "--rm", "--pull", "always", "--network", "none", definition],
      { env: anonymous },
    )
    if (published !== pinned) {
      throw new ServiceReleaseError(
        `${definition} does not print the definition it was made from; no tag was moved`,
      )
    }
    if (check) {
      const file = join(work, "published.yaml")
      writeFileSync(file, published)
      log(`Checking: ${check}`)
      run("sh", ["-c", check], {
        env: { ...anonymous, SERVICE_IMAGE: image, SERVICE_DEFINITION: file },
        show: true,
      })
    }

    // The definition last: it never names an image newer than the tags do.
    for (const [tag, target] of [
      ...tags.map((tag) => [tag, image] as const),
      [definitionTag, definition] as const,
    ]) {
      // Without prefer-index=false a single-platform image gets a new digest.
      run("docker", [
        "buildx",
        "imagetools",
        "create",
        "--prefer-index=false",
        "--tag",
        `${repository}:${tag}`,
        target,
      ])
      const { digest: shown } = find(
        `${repository}:${tag}`,
        parseImage(target).digest,
      )
      const moved = `${repository}@${shown}`
      if (moved !== target) {
        throw new ServiceReleaseError(
          `${repository}:${tag} is ${moved}, not ${target}`,
        )
      }
      log(`${repository}:${tag} is now ${target}`)
    }
    return { image, definition, definitionRef }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

const USAGE = `Usage: kk-service-release --image <repository:tag or repository@sha256:digest> [options]

Publishes a PCP service definition pinned to an image that is already pushed, checks
it as published, and only then moves the tags people follow. Needs docker with buildx,
signed in to the registry.

  --image <image>          the pushed image
  --commit <sha>           the commit it was built from (default: GITHUB_SHA)
  --definition <file>      the service definition (default: docs/pcp-service.yaml)
  --tag <tag>              a tag of the image to move; repeat for more (default: latest)
  --definition-tag <tag>   the tag of the definition (default: pcp-service)
  --check <command>        a shell command that must succeed before any tag moves;
                           it gets SERVICE_IMAGE and SERVICE_DEFINITION (a file)
`

/** The CLI, with output, environment and commands injected; returns the exit code. */
export const main = (
  argv: string[],
  log: (line: string) => void,
  env: Record<string, string | undefined> = process.env,
  run?: Exec,
): number => {
  const values: Record<string, string> = {}
  const tags: string[] = []
  const known = ["image", "commit", "definition", "definition-tag", "check"]
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === "--help" || arg === "-h") {
      log(USAGE)
      return 0
    }
    const key = arg.replace(/^--/, "")
    const value = argv[++i]
    if (!arg.startsWith("--") || (key !== "tag" && !known.includes(key))) {
      log(`error: Unknown option ${arg}\n${USAGE}`)
      return 2
    }
    if (!value) {
      log(`error: ${arg} needs a value\n${USAGE}`)
      return 2
    }
    if (key === "tag") tags.push(value)
    else values[key] = value
  }
  const commit = values.commit ?? env.GITHUB_SHA
  if (!values.image || !commit) {
    log(`error: --image and --commit are required\n${USAGE}`)
    return 2
  }
  try {
    const result = releaseService({
      image: values.image,
      commit,
      definition: values.definition,
      tags: tags.length > 0 ? tags : undefined,
      definitionTag: values["definition-tag"],
      check: values.check,
      log,
      run,
    })
    if (env.GITHUB_OUTPUT) {
      appendFileSync(
        env.GITHUB_OUTPUT,
        `image=${result.image}\ndefinition=${result.definition}\n`,
      )
    }
    if (env.GITHUB_STEP_SUMMARY) {
      appendFileSync(
        env.GITHUB_STEP_SUMMARY,
        `### Service\n\nImage: \`${result.image}\`\n\nDefinition that pins it: \`docker run --rm ${result.definitionRef}\`\n`,
      )
    }
    return 0
  } catch (error) {
    if (error instanceof ServiceReleaseError) {
      log(`error: ${error.message}`)
      return 1
    }
    throw error
  }
}
