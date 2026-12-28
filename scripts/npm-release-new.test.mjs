// Runs the real command and the real npm against a stand-in for npm's registry.
import { spawn } from "node:child_process"
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { waitForApproval } from "./npm-release-new.mjs"

const NAME = "@kaperkunde/x"
const SESSION = `npm_${"s".repeat(36)}`
const OTP = `npm_${"o".repeat(36)}`

/** npm's registry: web sign-in, two-factor per write, packages and trusts. */
const standIn = async () => {
  const npm = {
    doc: undefined,
    trusts: [],
    /** Approvals by id: undefined is waiting, true is yes, false is no. */
    answers: {},
    /** Does an approval also skip two-factor for what follows? */
    skips: false,
    skipping: false,
    sessions: 0,
    signOuts: 0,
    calls: [],
  }
  let ids = 0
  const server = createServer(async (req, res) => {
    let body = ""
    for await (const part of req) body += part
    const url = new URL(req.url, npm.url)
    const path = decodeURIComponent(url.pathname)
    const send = (status, data, headers = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...headers })
      res.end(JSON.stringify(data))
    }
    const links = () => {
      const id = `0a1b2c3d-1111-4222-8333-${String(++ids).padStart(12, "0")}`
      return {
        page: `${npm.url}auth/cli/${id}`,
        doneUrl: `${npm.url}-/v1/done?authId=${id}`,
      }
    }
    if (path === "/-/v1/login") {
      const { page, doneUrl } = links()
      return send(200, { loginUrl: page, doneUrl })
    }
    if (path === "/-/v1/done") {
      const answer = npm.answers[url.searchParams.get("authId")]
      // Once signed in, only that sign-in may ask.
      if (npm.sessions && req.headers.authorization !== `Bearer ${SESSION}`)
        return send(403, { message: "forbidden" })
      if (answer === undefined) return send(202, {}, { "retry-after": "1" })
      if (!answer) return send(403, { error: "denied" })
      if (npm.sessions === 0) {
        npm.sessions++
        return send(200, { token: SESSION })
      }
      npm.skipping = npm.skips
      return send(200, { token: OTP })
    }
    if (req.method === "GET" && path.startsWith("/@"))
      return path === `/${NAME}` && npm.doc
        ? send(200, npm.doc)
        : send(404, { error: "Not found" })

    if (req.headers.authorization !== `Bearer ${SESSION}` || !npm.sessions)
      return send(401, { error: "not signed in" })
    if (path.startsWith("/-/user/token/")) {
      npm.sessions--
      npm.signOuts++
      return send(200, {})
    }
    if (req.headers["npm-otp"] !== OTP && !npm.skipping) {
      const { page, doneUrl } = links()
      return send(
        401,
        { authUrl: page, doneUrl },
        { "www-authenticate": "OTP" },
      )
    }
    npm.calls.push(`${req.method} ${path}`)
    if (req.method === "PUT") {
      npm.doc = JSON.parse(body)
      npm.doc.time = { "0.0.0": new Date().toISOString() }
      return send(200, {})
    }
    if (req.method === "POST")
      npm.trusts.push(
        ...JSON.parse(body).map((t) => ({ ...t, id: `t${++ids}` })),
      )
    if (req.method === "DELETE") npm.trusts = []
    return send(200, npm.trusts)
  })
  await new Promise((r) => server.listen(0, "127.0.0.1", r))
  npm.url = `http://127.0.0.1:${server.address().port}/`
  npm.close = () => {
    server.closeAllConnections()
    return new Promise((r) => server.close(r))
  }
  return npm
}

let npm
let home
beforeEach(async () => {
  npm = await standIn()
  home = mkdtempSync(join(tmpdir(), "release-new-test-"))
  // The scripts take the repository to be the folder above their own.
  cpSync(fileURLToPath(new URL(".", import.meta.url)), join(home, "scripts"), {
    recursive: true,
  })
  mkdirSync(join(home, "tmp"))
  mkdirSync(join(home, "packages/x"), { recursive: true })
  mkdirSync(join(home, ".changeset"))
  writeFileSync(
    join(home, "packages/x/package.json"),
    JSON.stringify({ name: NAME, version: "0.0.0" }),
  )
  writeFileSync(
    join(home, ".changeset/new.md"),
    `---\n"${NAME}": minor\n---\n\nNew.\n`,
  )
})
afterEach(async () => {
  await npm.close()
  rmSync(home, { recursive: true, force: true })
})

/**
 * Runs the command. `decide(what, child)` is the person: true approves, false
 * refuses, undefined leaves the link alone.
 */
const start = (decide = () => true, { args = [NAME], env = {} } = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [join(home, "scripts/npm-release-new.mjs"), ...args],
      {
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          CI: "",
          NO_PROXY: "127.0.0.1",
          npm_config_noproxy: "127.0.0.1",
          NPM_CONFIG_REGISTRY: npm.url,
          TMPDIR: join(home, "tmp"),
          ...env,
        },
      },
    )
    const asked = []
    let output = ""
    let seen = 0
    child.stdout.setEncoding("utf8").on("data", (text) => {
      output += text
      const links = [...output.matchAll(/^APPROVE: (.+) (http\S+)\n/gm)]
      for (const [, what, link] of links.slice(seen)) {
        seen++
        asked.push(what)
        npm.answers[link.split("/").pop()] = decide(what, child)
      }
    })
    child.stderr.setEncoding("utf8").on("data", (text) => (output += text))
    child.on("error", reject)
    child.on("close", (status) => resolve({ status, output, asked }))
  })

/** Runs it, and checks what holds however it ends. */
const release = async (...args) => {
  const r = await start(...args)
  expect(npm.sessions).toBe(0)
  // npm keeps a compile cache there too.
  const left = readdirSync(join(home, "tmp"))
  expect(left.filter((f) => /^npm-(release|trust)/.test(f))).toEqual([])
  expect(r.output).not.toMatch(/npm_(s|o){5}/)
  return r
}

const SIGN_IN = "sign in to npm"
const PUBLISH = `publish the placeholder ${NAME}@0.0.0`
const ADD = `add the trusted publisher of ${NAME}`
const READ = `read the trusted publisher of ${NAME}`

describe("pnpm release:new", { timeout: 60_000 }, () => {
  it("publishes, adds the trust, checks both and signs out", async () => {
    const r = await release()
    expect(r.output).toContain("ready, checked at npm")
    expect(r.status).toBe(0)
    expect(r.asked).toEqual([SIGN_IN, PUBLISH, ADD, READ])
    expect(Object.keys(npm.doc.versions)).toEqual(["0.0.0"])
    expect(npm.trusts).toMatchObject([
      {
        type: "github",
        claims: {
          repository: "kaperkunde/common-public",
          workflow_ref: { file: "release.yml" },
        },
        permissions: ["createPackage"],
      },
    ])
    expect(npm.signOuts).toBe(1)
  })

  it("asks once when npm lets the first approval cover the rest", async () => {
    npm.skips = true
    const r = await release()
    expect(r.status).toBe(0)
    expect(r.asked).toEqual([SIGN_IN, PUBLISH])
    expect(npm.trusts).toHaveLength(1)
  })

  it("stops at a refused approval, and a second run continues", async () => {
    const first = await release((what) => what !== ADD)
    expect(first.status).toBe(1)
    expect(first.output).toContain(`${ADD}: the approval was refused`)
    expect(npm.trusts).toEqual([])
    expect(npm.signOuts).toBe(1)

    const second = await release()
    expect(second.status).toBe(0)
    expect(second.asked).toEqual([SIGN_IN, READ, ADD, READ])
    expect(npm.calls.filter((c) => c.startsWith("PUT"))).toHaveLength(1)
    expect(npm.trusts).toHaveLength(1)

    const third = await release()
    expect(third.status).toBe(0)
    expect(third.asked).toEqual([SIGN_IN, READ])
    expect(npm.trusts).toHaveLength(1)
  })

  it("stops at a refused sign-in", async () => {
    const r = await release(() => false)
    expect(r.status).toBe(1)
    expect(r.output).toContain("sign-in: the approval was refused")
    expect(npm.doc).toBeUndefined()
  })

  it("signs out when it is stopped halfway", async () => {
    const r = await release((what, child) => {
      if (what !== ADD) return true
      child.kill("SIGTERM")
    })
    expect(r.status).toBe(1)
    expect(r.output).toContain("stopped by SIGTERM")
    expect(npm.signOuts).toBe(1)
    expect((await release()).status).toBe(0)
    expect(npm.calls.filter((c) => c.startsWith("PUT"))).toHaveLength(1)
  })

  it("replaces a trust that may have expired", async () => {
    await release()
    npm.doc.time["0.0.0"] = "2020-01-01T00:00:00.000Z"
    const [old] = npm.trusts
    expect((await release()).status).toBe(0)
    expect(npm.trusts).toHaveLength(1)
    expect(npm.trusts[0].id).not.toBe(old.id)
  })

  it("stops before npm is asked for anything", async () => {
    const stops = async (why, options) => {
      const r = await release(undefined, options)
      expect(r.output).toContain(why)
      expect(r.status).not.toBe(0)
      expect(r.asked).toEqual([])
    }
    await stops("never in CI", { env: { CI: "true" } })
    await stops("Usage", { args: [] })
    await stops("not a public package", { args: ["@kaperkunde/nope"] })
    npm.doc = { versions: { "0.1.0": {} } }
    await stops("is on npm already")
    npm.doc = undefined
    rmSync(join(home, ".changeset/new.md"))
    await stops("nothing to release")
  })
})

describe("waitForApproval", () => {
  it("gives up when nobody approves", async () => {
    const { signal } = new AbortController()
    await expect(
      waitForApproval(`${npm.url}-/v1/done?authId=x`, signal, { ms: 50 }),
    ).rejects.toThrow("nobody approved in time")
  })
})
