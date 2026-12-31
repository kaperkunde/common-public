import net from "node:net"
import { setTimeout as sleep } from "node:timers/promises"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  startConnector,
  type ConnectionEnd,
  type Connector,
  type ConnectorStatus,
  type ConnectorTarget,
} from "./connector.ts"
import { CloseCode } from "./control.ts"
import { encodeFrame, encodeOpenMeta, FrameType } from "./frames.ts"
import { createRelay } from "./relay/relay.ts"

/**
 * A connection can die without a word: packets are lost, or the computer
 * moves to another network. The socket then never fires `close`, so nothing
 * here may wait for it.
 */

const realSetImmediate = setImmediate
const HOSTNAMES = ["alice.pcp.test"]

/** A WebSocket that does only what the test makes it do. */
class FakeSocket extends EventTarget {
  static all: FakeSocket[] = []

  binaryType = "blob"
  bufferedAmount = 0
  sent: unknown[] = []
  closeCalls = 0
  /** Whether the other side answers a close, as a live one does. */
  answersClose = false

  constructor() {
    super()
    FakeSocket.all.push(this)
  }

  send(data: unknown) {
    this.sent.push(data)
  }

  close(code = 1005) {
    this.closeCalls += 1

    if (this.answersClose) {
      this.fireClose(code)
    }
  }

  open() {
    this.dispatchEvent(new Event("open"))
  }

  receive(data: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data }))
  }

  ready() {
    this.open()
    this.receive(JSON.stringify({ type: "ready", hostnames: HOSTNAMES }))
  }

  fireClose(code: number) {
    this.dispatchEvent(Object.assign(new Event("close"), { code }))
  }

  get pings() {
    return this.sent.filter((data) => data === '{"type":"ping"}').length
  }
}

describe("a connection that dies without closing", () => {
  let connector: Connector
  let statuses: ConnectorStatus[]
  let ends: ConnectionEnd[]
  let logs: string[]

  const start = (https: () => ConnectorTarget | null = () => null) => {
    connector = startConnector({
      key: "pcpgg_test_key",
      https,
      http: () => null,
      onStatus: (status) => statuses.push(status),
      onConnectionEnd: (end) => {
        ends.push(end)
        throw new Error("diagnostics are down")
      },
      log: (message) => logs.push(message),
      WebSocket: FakeSocket as unknown as typeof WebSocket,
    })
    return FakeSocket.all[0]!
  }

  const offline = () => statuses.filter(({ state }) => state === "offline")

  /** Lets time pass until the connector dials again; returns how long. */
  const untilNextSocket = (limitMs: number) => {
    const count = FakeSocket.all.length

    for (let waited = 0; waited <= limitMs; waited += 100) {
      if (FakeSocket.all.length > count) {
        return waited
      }

      vi.advanceTimersByTime(100)
    }

    throw new Error(`No new attempt within ${limitMs} ms`)
  }

  beforeEach(() => {
    vi.useFakeTimers()
    FakeSocket.all = []
    statuses = []
    ends = []
    logs = []
  })

  afterEach(async () => {
    const stopped = connector.stop()
    await vi.advanceTimersByTimeAsync(10_000)
    await stopped
    expect(vi.getTimerCount()).toBe(0)
    vi.useRealTimers()
  })

  const openStream = () =>
    encodeFrame(FrameType.Open, 1, encodeOpenMeta({ port: "https" })).buffer

  it("is given up within 20 seconds and dialled again", () => {
    const socket = start()
    socket.ready()
    expect(connector.status().state).toBe("online")

    expect(untilNextSocket(21_500)).toBeGreaterThan(20_000)
    expect(offline()).toHaveLength(1)
    expect(offline()[0]).toMatchObject({
      hostnames: [],
      lastError: "The connection to pcp.gg dropped.",
      retryAt: expect.any(Date),
    })
    expect(socket.closeCalls).toBe(1)

    const { pings } = socket
    FakeSocket.all[1]!.ready()
    vi.advanceTimersByTime(15_000)
    expect(socket.pings).toBe(pings)
    expect(connector.status().state).toBe("online")
  })

  it("stays up for as long as the relay answers", () => {
    const socket = start()
    socket.ready()

    for (let i = 0; i < 20; i += 1) {
      vi.advanceTimersByTime(5_000)
      socket.receive('{"type":"pong"}')
    }

    expect(FakeSocket.all).toHaveLength(1)
    expect(connector.status().state).toBe("online")
  })

  it("sits out stalls of 15 seconds, however often they come", () => {
    const socket = start()
    socket.ready()

    for (let i = 0; i < 20; i += 1) {
      // Off the beat of the pings, so that every phase of it is tried.
      vi.advanceTimersByTime(700)
      socket.receive('{"type":"pong"}')
      vi.advanceTimersByTime(15_000)
      socket.receive('{"type":"pong"}')
    }

    expect(FakeSocket.all).toHaveLength(1)
    expect(ends).toEqual([])
  })

  it("recovers each time it dies again, and says how each one ended", () => {
    start()

    for (let i = 0; i < 5; i += 1) {
      const socket = FakeSocket.all[i]!
      socket.ready()
      vi.advanceTimersByTime(2_000)
      socket.receive('{"type":"pong"}')
      untilNextSocket(21_500)
      expect(socket.closeCalls).toBe(1)
      // The close of the one before comes while the next is in use.
      FakeSocket.all[i - 1]?.fireClose(1006)
    }

    expect(FakeSocket.all).toHaveLength(6)
    expect(ends).toEqual(
      Array.from({ length: 5 }, () => ({
        reason: "silent",
        code: undefined,
        wasOnline: true,
        silentMs: 18_000,
        streams: 0,
      })),
    )
  })

  it("ends the open streams, counts them, and replays none", async () => {
    const accepted: net.Socket[] = []
    let closed = 0
    const pcp = net.createServer((socket) => {
      accepted.push(socket)
      socket.on("error", () => {})
      socket.on("close", () => (closed += 1))
    })
    await new Promise<void>((resolve) => pcp.listen(0, "127.0.0.1", resolve))
    const { port } = pcp.address() as net.AddressInfo
    /** Real sockets need real time, which the fake timers do not hold up. */
    const until = async (check: () => boolean) => {
      for (let i = 0; i < 100_000 && !check(); i += 1) {
        await new Promise((resolve) => realSetImmediate(resolve))
      }
      expect(check()).toBe(true)
    }

    const socket = start(() => ({ host: "127.0.0.1", port }))
    socket.ready()
    socket.receive(openStream())
    await until(() => accepted.length === 1)

    untilNextSocket(21_500)
    FakeSocket.all[1]!.ready()
    await until(() => closed === 1)

    expect(ends).toMatchObject([{ reason: "silent", streams: 1 }])
    expect(accepted).toHaveLength(1)
    expect(FakeSocket.all[1]!.sent).toHaveLength(1)
    pcp.close()
  })

  it("tells a close from silence, without the key or a name", () => {
    const socket = start()
    socket.ready()
    vi.advanceTimersByTime(1_000)
    socket.fireClose(1006)

    expect(ends).toEqual([
      {
        reason: "closed",
        code: 1006,
        wasOnline: true,
        silentMs: 1_000,
        streams: 0,
      },
    ])
    const line = logs.find((message) => message.startsWith("Connection ended"))
    expect(line).toBe(
      "Connection ended: closed (code 1006), 1000 ms after the last word from pcp.gg, 0 streams open",
    )
  })

  it("survives a stream for a port that is closed", async () => {
    const socket = start(() => null)
    socket.ready()
    // An error nobody listens for would fail this run.
    socket.receive(openStream())
    await vi.advanceTimersByTimeAsync(1_000)
    expect(connector.status().state).toBe("online")
    // The hello, and the RESET that refuses the stream.
    expect(socket.sent).toHaveLength(2)
  })

  it.each([
    ["a final code", CloseCode.Revoked],
    ["the code for a replaced connection", CloseCode.Replaced],
    ["no code of ours", 1006],
  ])("ignores a late close with %s", (_name, code) => {
    const socket = start()
    socket.ready()
    untilNextSocket(60_000)
    FakeSocket.all[1]!.ready()
    const before = statuses.length

    socket.fireClose(code)
    vi.advanceTimersByTime(15_000)

    expect(statuses).toHaveLength(before)
    expect(connector.status().state).toBe("online")
    expect(FakeSocket.all).toHaveLength(2)
  })

  it("schedules one retry when the close comes before it", () => {
    const socket = start()
    socket.ready()

    for (let i = 0; i < 600 && offline().length === 0; i += 1) {
      vi.advanceTimersByTime(100)
    }

    socket.fireClose(1006)
    expect(offline()).toHaveLength(1)
    vi.advanceTimersByTime(5_000)
    expect(FakeSocket.all).toHaveLength(2)
  })

  it("ignores late messages, and opens no stream for them", () => {
    let dialled = 0
    const socket = start(() => {
      dialled += 1
      return { host: "127.0.0.1", port: 1 }
    })
    socket.ready()
    socket.receive(openStream())
    expect(dialled).toBe(1)

    untilNextSocket(60_000)
    const before = statuses.length
    const { sent } = socket
    const sentBefore = sent.length
    socket.ready()
    socket.receive(openStream())

    expect(dialled).toBe(1)
    expect(statuses).toHaveLength(before)
    // Above all no hello, which would take the new connection's place.
    expect(sent).toHaveLength(sentBefore)
  })

  it("gives up an attempt that never opens", () => {
    const socket = start()

    expect(untilNextSocket(25_000)).toBeGreaterThan(10_000)
    expect(socket.closeCalls).toBe(1)
    expect(offline()).toHaveLength(1)
    expect(offline()[0]!.lastError).toMatch(/Could not reach pcp\.gg/)
    expect(ends).toMatchObject([
      { reason: "timeout", wasOnline: false, silentMs: 20_000 },
    ])
  })

  it("gives up an attempt that opens but is never ready", () => {
    const socket = start()
    vi.advanceTimersByTime(10_000)
    socket.open()
    // An answer that is not `ready` buys no more time.
    socket.receive('{"type":"pong"}')

    untilNextSocket(15_000)
    expect(socket.closeCalls).toBe(1)
    expect(offline()).toHaveLength(1)
  })

  it("can be stopped within a few seconds", async () => {
    const socket = start()
    socket.ready()

    let stops = 0
    void connector.stop().then(() => (stops += 1))
    void connector.stop().then(() => (stops += 1))
    await vi.advanceTimersByTimeAsync(5_000)

    expect(stops).toBe(2)
    expect(socket.closeCalls).toBe(1)
    expect(connector.status().state).toBe("stopped")

    const before = statuses.length
    socket.fireClose(1006)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(statuses).toHaveLength(before)
    expect(FakeSocket.all).toHaveLength(1)
    expect(ends).toEqual([])
  })

  it("stops at once when the relay answers the close", async () => {
    const socket = start()
    socket.ready()
    socket.answersClose = true
    await connector.stop()
    expect(connector.status().state).toBe("stopped")
  })
})

describe("a network that swallows everything", () => {
  const listen = (server: net.Server) =>
    new Promise<number>((resolve) =>
      server.listen(0, "127.0.0.1", () =>
        resolve((server.address() as net.AddressInfo).port),
      ),
    )

  it("is left for a new connection, which the old one cannot end", async () => {
    const events: [string, Record<string, unknown> | undefined][] = []
    const relay = createRelay({
      log: (event, fields) => events.push([event, fields]),
      directory: {
        authorize: async () => ({
          deviceId: "dev_alice",
          hostnames: HOSTNAMES,
          generation: 1,
        }),
        report: async () => ({ disconnect: [] }),
      },
    })
    const relayPort = await listen(relay.tunnelServer)
    const httpPort = await listen(relay.httpServer)
    // Takes PCP's place, and never answers.
    const accepted: net.Socket[] = []
    const pcp = net.createServer((socket) => {
      socket.on("error", () => {})
      accepted.push(socket)
    })
    const pcpPort = await listen(pcp)
    // Between the two: holds back what the first connection carries.
    const links: { client: net.Socket; upstream: net.Socket }[] = []
    const proxy = net.createServer((client) => {
      const upstream = net.connect(relayPort, "127.0.0.1")
      client.on("error", () => upstream.destroy())
      upstream.on("error", () => client.destroy())
      client.pipe(upstream).pipe(client)
      links.push({ client, upstream })
    })
    const proxyPort = await listen(proxy)
    const states: string[] = []
    const connector = startConnector({
      key: "pcpgg_test_key",
      relayUrl: `ws://127.0.0.1:${proxyPort}/v1/connect`,
      https: () => null,
      http: { host: "127.0.0.1", port: pcpPort },
      onStatus: ({ state }) => states.push(state),
      backoff: { firstMs: 50, maxMs: 200 },
      pingIntervalMs: 300,
    })

    try {
      await vi.waitFor(() => expect(states.at(-1)).toBe("online"), 5000)
      const { client, upstream } = links[0]!
      const visitor = net.connect(httpPort, "127.0.0.1")
      let visitorClosed = false
      visitor.on("error", () => {})
      visitor.on("close", () => (visitorClosed = true))
      visitor.resume()
      visitor.write(
        `GET /.well-known/acme-challenge/abc HTTP/1.1\r\nHost: ${HOSTNAMES[0]}\r\n\r\n`,
      )
      await vi.waitFor(() => expect(accepted).toHaveLength(1), 5000)
      client.unpipe(upstream)
      upstream.unpipe(client)

      await vi.waitFor(() => expect(links).toHaveLength(2), 5000)
      await vi.waitFor(() => expect(states.at(-1)).toBe("online"), 5000)
      expect(states).toEqual([
        "connecting",
        "online",
        "offline",
        "connecting",
        "online",
      ])

      // The old socket is still open, yet what hung on it is let go.
      await vi.waitFor(() => expect(visitorClosed).toBe(true), 1000)
      expect(upstream.closed).toBe(false)
      expect(accepted).toHaveLength(1)
      const replaced = events.find(([event]) => event === "tunnel.replaced")
      expect(replaced?.[1]).toEqual({
        device: "dev_alice",
        silentMs: expect.any(Number),
        streams: 1,
      })
      expect(replaced?.[1]?.silentMs).toBeGreaterThan(800)

      // The network is back: "replaced by another connection" arrives late.
      client.pipe(upstream).pipe(client)
      await sleep(300)
      expect(links).toHaveLength(2)
      expect(states).toHaveLength(5)
      expect(relay.hostnames()).toEqual(HOSTNAMES)
      expect(events.map(([event]) => event)).not.toContain("tunnel.down")
    } finally {
      await connector.stop()
      await relay.close()
      proxy.close()
      pcp.close()
    }
  })

  it("is not mistaken for this process being held up", async () => {
    const relay = createRelay({
      directory: {
        authorize: async () => ({
          deviceId: "dev_alice",
          hostnames: HOSTNAMES,
          generation: 1,
        }),
        report: async () => ({ disconnect: [] }),
      },
    })
    const states: string[] = []
    const connector = startConnector({
      key: "pcpgg_test_key",
      relayUrl: `ws://127.0.0.1:${await listen(relay.tunnelServer)}/v1/connect`,
      https: () => null,
      http: () => null,
      onStatus: ({ state }) => states.push(state),
      pingIntervalMs: 100,
    })

    try {
      await vi.waitFor(() => expect(states.at(-1)).toBe("online"), 5000)
      // Nothing runs for ten intervals, then the timers do before the network.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000)
      await sleep(500)
      expect(states).toEqual(["connecting", "online"])
    } finally {
      await connector.stop()
      await relay.close()
    }
  })

  it("is dropped by the relay too, which says it was silent", async () => {
    const events: [string, Record<string, unknown> | undefined][] = []
    const relay = createRelay({
      directory: {
        authorize: async () => ({
          deviceId: "dev_alice",
          hostnames: HOSTNAMES,
          generation: 1,
        }),
        report: async () => ({ disconnect: [] }),
      },
      log: (event, fields) => events.push([event, fields]),
      pingIntervalMs: 200,
    })
    const relayPort = await listen(relay.tunnelServer)
    const links: net.Socket[] = []
    const proxy = net.createServer((client) => {
      const upstream = net.connect(relayPort, "127.0.0.1")
      client.on("error", () => upstream.destroy())
      upstream.on("error", () => client.destroy())
      client.pipe(upstream).pipe(client)
      links.push(client, upstream)
    })
    const connector = startConnector({
      key: "pcpgg_test_key",
      relayUrl: `ws://127.0.0.1:${await listen(proxy)}/v1/connect`,
      https: () => null,
      http: () => null,
    })

    try {
      await vi.waitFor(
        () => expect(connector.status().state).toBe("online"),
        5000,
      )
      links[0]!.unpipe(links[1])
      links[1]!.unpipe(links[0])
      await vi.waitFor(() => expect(relay.hostnames()).toEqual([]), 5000)
      expect(events.find(([event]) => event === "tunnel.down")?.[1]).toEqual({
        device: "dev_alice",
        reason: "silent",
        code: 1006,
        silentMs: expect.any(Number),
        streams: 0,
      })
    } finally {
      await connector.stop()
      await relay.close()
      proxy.close()
    }
  })
})
