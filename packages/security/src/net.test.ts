import http from "node:http"
import type { AddressInfo } from "node:net"

import { describe, expect, it } from "vitest"

import {
  describeFetchError,
  isPublicAddress,
  NotPublicError,
  publicFetch,
  publicLookup,
  readCapped,
} from "./net"

describe("isPublicAddress", () => {
  it.each([
    "8.8.8.8",
    "1.1.1.1",
    "2606:4700:4700::1111",
    "2001:4860:4860::8888",
  ])("allows %s", (a) => {
    expect(isPublicAddress(a)).toBe(true)
  })

  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "198.18.0.1",
    "168.63.129.16",
    "::1",
    "::",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "64:ff9b::7f00:1",
    "2002:7f00:1::",
    "fd00::1",
    "fe80::1%eth0",
    "2001:db8::1",
    "2001::1",
    "2001:4:112::1",
    "2001:1ff::1",
    "not-an-address",
  ])("refuses %s", (a) => {
    expect(isPublicAddress(a)).toBe(false)
  })
})

describe("publicLookup", () => {
  it("refuses, as the socket connects, a name that resolves to loopback", async () => {
    const error = await new Promise<unknown>((resolve) => {
      publicLookup()("localhost", {}, (err) => resolve(err))
    })
    expect(error).toBeInstanceOf(NotPublicError)
  })
})

describe("publicFetch", () => {
  it("refuses a loopback literal and a name that resolves to one", async () => {
    await expect(publicFetch("http://127.0.0.1:65000/")).rejects.toBeInstanceOf(
      NotPublicError,
    )
    await expect(publicFetch("http://localhost:65000/")).rejects.toBeInstanceOf(
      NotPublicError,
    )
  })

  it("refuses credentials and other schemes", async () => {
    await expect(publicFetch("http://a:b@example.com/")).rejects.toThrow(
      /credentials/,
    )
    await expect(publicFetch("file:///etc/passwd")).rejects.toThrow(
      /not fetched/,
    )
  })

  it("connects where the policy allows, and refuses redirects unless asked", async () => {
    const server = http.createServer((req, res) => {
      if (req.url === "/go") {
        res.writeHead(302, { location: "/here" }).end()
      } else {
        res.end("ok")
      }
    })
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
    const { port } = server.address() as AddressInfo
    const allow = (a: string) => a === "127.0.0.1"

    try {
      const res = await publicFetch(`http://127.0.0.1:${port}/here`, { allow })
      expect(await res.text()).toBe("ok")
      await expect(
        publicFetch(`http://127.0.0.1:${port}/go`, { allow }),
      ).rejects.toThrow(/redirected/)
      const followed = await publicFetch(`http://127.0.0.1:${port}/go`, {
        allow,
        maxRedirects: 1,
      })
      expect(await followed.text()).toBe("ok")
    } finally {
      server.close()
    }
  })

  it("drops credentials on a redirect to another origin, and a 303 becomes a GET", async () => {
    const echo = http.createServer((req, res) => {
      let body = ""
      req.on("data", (c) => (body += c))
      req.on("end", () =>
        res.end(
          JSON.stringify({
            method: req.method,
            authorization: req.headers.authorization ?? null,
            cookie: req.headers.cookie ?? null,
            body,
          }),
        ),
      )
    })
    await new Promise<void>((r) => echo.listen(0, "127.0.0.1", r))
    const echoPort = (echo.address() as AddressInfo).port

    const origin = http.createServer((req, res) => {
      if (req.url === "/away") {
        res.writeHead(303, { location: `http://127.0.0.1:${echoPort}/` }).end()
      } else if (req.url === "/same") {
        res.writeHead(302, { location: "/echo" }).end()
      } else {
        res.end(JSON.stringify({ authorization: req.headers.authorization }))
      }
    })
    await new Promise<void>((r) => origin.listen(0, "127.0.0.1", r))
    const originPort = (origin.address() as AddressInfo).port
    const allow = (a: string) => a === "127.0.0.1"
    const secret = { authorization: "Bearer s3cret", cookie: "sid=1" }

    try {
      const away = await publicFetch(`http://127.0.0.1:${originPort}/away`, {
        allow,
        maxRedirects: 1,
        method: "POST",
        headers: { ...secret, "content-type": "text/plain" },
        body: "payload",
      })
      expect(await away.json()).toEqual({
        method: "GET",
        authorization: null,
        cookie: null,
        body: "",
      })

      const same = await publicFetch(`http://127.0.0.1:${originPort}/same`, {
        allow,
        maxRedirects: 1,
        headers: secret,
      })
      expect(await same.json()).toEqual({ authorization: "Bearer s3cret" })
    } finally {
      echo.close()
      origin.close()
    }
  })
})

describe('publicFetch with redirect: "manual"', () => {
  it("hands the 3xx back, following nothing", async () => {
    let asked = 0
    const server = http.createServer((_req, res) => {
      asked++
      res.writeHead(302, { location: "http://10.0.0.1/" }).end()
    })
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
    const { port } = server.address() as AddressInfo
    const allow = (a: string) => a === "127.0.0.1"

    try {
      for (const maxRedirects of [0, 3]) {
        const res = await publicFetch(`http://127.0.0.1:${port}/`, {
          allow,
          maxRedirects,
          redirect: "manual",
        })
        expect(res.status).toBe(302)
        expect(res.headers.get("location")).toBe("http://10.0.0.1/")
      }
      expect(asked).toBe(2)
    } finally {
      server.close()
    }
  })
})

describe("readCapped", () => {
  const stream = (...parts: string[]) =>
    new Response(
      new ReadableStream({
        start(controller) {
          for (const part of parts) {
            controller.enqueue(new TextEncoder().encode(part))
          }
          controller.close()
        },
      }),
    )

  it("reads a whole body within the limit, and at it", async () => {
    const read = await readCapped(stream("ab", "cd"), 4)
    expect(read.bytes.toString()).toBe("abcd")
    expect(read.truncated).toBe(false)
  })

  it("cuts a body over the limit and stops reading", async () => {
    let cancelled = false
    const endless = new Response(
      new ReadableStream({
        pull(controller) {
          controller.enqueue(new TextEncoder().encode("abc"))
        },
        cancel() {
          cancelled = true
        },
      }),
    )
    const read = await readCapped(endless, 7)
    expect(read.bytes.toString()).toBe("abcabca")
    expect(read.truncated).toBe(true)
    expect(cancelled).toBe(true)
  })

  it("takes no body as empty", async () => {
    const read = await readCapped({ body: null }, 1)
    expect(read).toMatchObject({ truncated: false })
    expect(read.bytes.length).toBe(0)
  })
})

describe("describeFetchError", () => {
  it("says a timeout, the system's code, or the message cut short", () => {
    expect(
      describeFetchError(new DOMException("x", "TimeoutError"), 5_000),
    ).toBe("no answer within 5 seconds")
    expect(
      describeFetchError(
        new TypeError("fetch failed", {
          cause: Object.assign(new Error("no"), { code: "ECONNREFUSED" }),
        }),
        1,
      ),
    ).toBe("ECONNREFUSED")
    expect(describeFetchError(new Error("y".repeat(300)), 1)).toHaveLength(200)
    expect(describeFetchError("plain", 1)).toBe("plain")
  })
})
