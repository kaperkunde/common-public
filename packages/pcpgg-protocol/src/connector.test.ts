import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  startConnector,
  type Connector,
  type ConnectorStatus,
} from "./connector.ts"
import { CloseCode } from "./control.ts"

/**
 * The connector against a WebSocket double that does only what a test tells
 * it to. In particular its close() sends no close event, as Node's WebSocket
 * does over a line that went dead: the closing handshake waits for a frame
 * that never comes, until TCP gives up many minutes later.
 */

type Listener = (event: unknown) => void

class SilentSocket {
  static made: SilentSocket[] = []

  binaryType = "blob"
  bufferedAmount = 0
  sent: string[] = []
  closes: { code?: number; reason?: string }[] = []
  listeners = new Map<string, Listener[]>()

  readonly url: string

  constructor(url: string) {
    this.url = url
    SilentSocket.made.push(this)
  }

  addEventListener(type: string, listener: Listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
  }

  send(data: string | Uint8Array) {
    if (typeof data === "string") {
      this.sent.push(data)
    }
  }

  close(code?: number, reason?: string) {
    this.closes.push({ code, reason })
  }

  emit(type: string, event: unknown = {}) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event)
    }
  }

  ready(hostnames = ["alice.pcp.test"]) {
    this.emit("open")
    this.emit("message", {
      data: JSON.stringify({ type: "ready", hostnames }),
    })
  }
}

const PING = 1_000
// The ping tick that first finds 2.5 pings of silence.
const STALL = PING * 2

let connector: Connector | null = null
let statuses: ConnectorStatus[] = []

function start(
  extra: { openTimeoutMs?: number; closeTimeoutMs?: number } = {},
) {
  connector = startConnector({
    key: "pcpgg_test_key",
    relayUrl: "wss://relay.test/v1/connect",
    https: { host: "127.0.0.1", port: 1 },
    http: { host: "127.0.0.1", port: 2 },
    WebSocket: SilentSocket as unknown as typeof WebSocket,
    backoff: { firstMs: 100, maxMs: 100 },
    pingIntervalMs: PING,
    onStatus: (status) => statuses.push(status),
    ...extra,
  })
  return connector
}

const socket = (n: number) => SilentSocket.made[n]!

beforeEach(() => {
  vi.useFakeTimers()
  SilentSocket.made = []
  statuses = []
})

afterEach(async () => {
  const stopping = connector?.stop()
  await vi.runAllTimersAsync()
  await stopping
  connector = null
  vi.useRealTimers()
})

describe("a connector whose line goes dead", () => {
  it("goes offline as soon as pcp.gg stops answering, without waiting for close", async () => {
    const c = start()
    socket(0).ready()
    expect(c.status().state).toBe("online")

    // Pings go out, nothing comes back.
    await vi.advanceTimersByTimeAsync(STALL + PING)

    expect(c.status().state).toBe("offline")
    expect(c.status().lastError).toBe("pcp.gg stopped answering.")
    expect(c.status().retryAt).toBeInstanceOf(Date)
    expect(socket(0).closes).toHaveLength(1)
  })

  it("dials again on its own and comes back online", async () => {
    const c = start()
    socket(0).ready()

    await vi.advanceTimersByTimeAsync(STALL + PING)
    await vi.advanceTimersByTimeAsync(100)

    expect(SilentSocket.made).toHaveLength(2)
    socket(1).ready(["alice.pcp.test"])
    expect(c.status()).toEqual({
      state: "online",
      hostnames: ["alice.pcp.test"],
    })
  })

  it("ignores the old socket's close when it finally comes", async () => {
    const c = start()
    socket(0).ready()
    await vi.advanceTimersByTimeAsync(STALL + PING + 100)
    socket(1).ready()

    // A quarter of an hour later TCP gives up on the old line.
    socket(0).emit("close", { code: 1006 })
    socket(0).emit("close", { code: CloseCode.Unauthorized })

    expect(c.status().state).toBe("online")
    await vi.advanceTimersByTimeAsync(1_000)
    expect(SilentSocket.made).toHaveLength(2)
  })

  it("ignores what the old socket says after it was given up", async () => {
    const c = start()
    socket(0).ready()
    await vi.advanceTimersByTimeAsync(STALL + PING)
    expect(c.status().state).toBe("offline")

    socket(0).emit("message", {
      data: JSON.stringify({ type: "ready", hostnames: ["old.pcp.test"] }),
    })

    expect(c.status().state).toBe("offline")
  })

  it("keeps answering while pcp.gg answers its pings", async () => {
    const c = start()
    socket(0).ready()

    for (let i = 0; i < 10; i++) {
      await vi.advanceTimersByTimeAsync(PING)
      socket(0).emit("message", { data: '{"type":"pong"}' })
    }

    expect(c.status().state).toBe("online")
    expect(socket(0).closes).toHaveLength(0)
    expect(SilentSocket.made).toHaveLength(1)
  })

  it("gives up on a relay that never accepts the WebSocket", async () => {
    const c = start({ openTimeoutMs: 5_000 })

    await vi.advanceTimersByTimeAsync(5_000)

    expect(c.status().state).toBe("offline")
    expect(socket(0).closes).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(100)
    expect(SilentSocket.made).toHaveLength(2)

    // The first one opening late changes nothing.
    socket(0).emit("open")
    expect(socket(0).sent).toHaveLength(0)
  })

  it("stops even when the close handshake never finishes", async () => {
    const c = start({ closeTimeoutMs: 2_000 })
    socket(0).ready()

    let done = false
    const stopping = c.stop().then(() => (done = true))
    expect(socket(0).closes).toEqual([{ code: 1000, reason: "Stopped" }])

    await vi.advanceTimersByTimeAsync(1_999)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await stopping

    expect(c.status().state).toBe("stopped")
    expect(c.stop()).toBe(c.stop())
    await vi.advanceTimersByTimeAsync(10_000)
    expect(SilentSocket.made).toHaveLength(1)
  })

  it("retries after a protocol error whose close never arrives", async () => {
    const c = start({ closeTimeoutMs: 2_000 })
    socket(0).ready()

    // A frame of an unknown type.
    socket(0).emit("message", {
      data: new Uint8Array([0xff, 0, 0, 0, 1, 0, 0, 0, 0]).buffer,
    })
    expect(socket(0).closes).toEqual([
      { code: CloseCode.Protocol, reason: "Protocol error" },
    ])

    await vi.advanceTimersByTimeAsync(2_000)
    expect(c.status().state).toBe("offline")
    await vi.advanceTimersByTimeAsync(100)
    expect(SilentSocket.made).toHaveLength(2)
  })
})

describe("a connector whose socket closes", () => {
  it("retries after a close, once", async () => {
    const c = start()
    socket(0).ready()

    socket(0).emit("close", { code: 1006 })
    socket(0).emit("close", { code: 1006 })

    expect(c.status().state).toBe("offline")
    expect(c.status().lastError).toBe("The connection to pcp.gg dropped.")
    await vi.advanceTimersByTimeAsync(100)
    expect(SilentSocket.made).toHaveLength(2)
  })

  it("stops for good when pcp.gg refuses the key", async () => {
    const c = start()
    socket(0).emit("open")
    socket(0).emit("close", { code: CloseCode.Unauthorized })

    expect(c.status().state).toBe("unauthorized")
    await vi.advanceTimersByTimeAsync(60_000)
    expect(SilentSocket.made).toHaveLength(1)
  })
})
