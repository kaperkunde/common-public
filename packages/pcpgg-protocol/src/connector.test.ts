import net from "node:net"
import { setTimeout as sleep } from "node:timers/promises"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  startConnector,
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

  const start = (https: () => ConnectorTarget | null = () => null) => {
    connector = startConnector({
      key: "pcpgg_test_key",
      https,
      http: () => null,
      onStatus: (status) => statuses.push(status),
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
  })

  afterEach(async () => {
    const stopped = connector.stop()
    await vi.advanceTimersByTimeAsync(10_000)
    await stopped
    expect(vi.getTimerCount()).toBe(0)
    vi.useRealTimers()
  })

  it("is given up and dialled again within a minute", () => {
    const socket = start()
    socket.ready()
    expect(connector.status().state).toBe("online")

    expect(untilNextSocket(55_000)).toBeGreaterThan(25_000)
    expect(offline()).toHaveLength(1)
    expect(offline()[0]).toMatchObject({
      hostnames: [],
      lastError: "The connection to pcp.gg dropped.",
      retryAt: expect.any(Date),
    })
    expect(socket.closeCalls).toBe(1)

    const { pings } = socket
    FakeSocket.all[1]!.ready()
    vi.advanceTimersByTime(30_000)
    expect(socket.pings).toBe(pings)
    expect(connector.status().state).toBe("online")
  })

  it("stays up for as long as the relay answers", () => {
    const socket = start()
    socket.ready()

    for (let i = 0; i < 20; i += 1) {
      vi.advanceTimersByTime(25_000)
      socket.receive('{"type":"pong"}')
    }

    expect(FakeSocket.all).toHaveLength(1)
    expect(connector.status().state).toBe("online")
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
    vi.advanceTimersByTime(20_000)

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
    const open = () =>
      encodeFrame(FrameType.Open, 1, encodeOpenMeta({ port: "https" })).buffer
    socket.ready()
    socket.receive(open())
    expect(dialled).toBe(1)

    untilNextSocket(60_000)
    const before = statuses.length
    const { sent } = socket
    const sentBefore = sent.length
    socket.ready()
    socket.receive(open())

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
    const relayPort = await listen(relay.tunnelServer)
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
      http: () => null,
      onStatus: ({ state }) => states.push(state),
      backoff: { firstMs: 50, maxMs: 200 },
      pingIntervalMs: 300,
    })

    try {
      await vi.waitFor(() => expect(states.at(-1)).toBe("online"), 5000)
      const { client, upstream } = links[0]!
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

      // The network is back: "replaced by another connection" arrives late.
      client.pipe(upstream).pipe(client)
      await sleep(300)
      expect(links).toHaveLength(2)
      expect(states).toHaveLength(5)
      expect(relay.hostnames()).toEqual(HOSTNAMES)
    } finally {
      await connector.stop()
      await relay.close()
      proxy.close()
    }
  })
})
