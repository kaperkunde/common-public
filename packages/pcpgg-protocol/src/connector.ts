import net from "node:net"

import {
  CloseCode,
  DEFAULT_RELAY_URL,
  FINAL_CLOSE_CODES,
  PROTOCOL_VERSION,
  parseRelayMessage,
} from "./control.ts"
import type { TunnelPort } from "./frames.ts"
import { bridge, Mux } from "./mux.ts"

/**
 * The connector: runs next to PCP, dials out to the pcp.gg relay, and
 * answers every connection the relay passes down by dialling PCP on this
 * computer. HTTPS connections arrive still encrypted and go to PCP's own
 * HTTPS listener, which holds the certificate for the owner's name, so the
 * TLS session runs from the assistant to PCP with nothing in between that
 * can read it.
 *
 * No dependencies beyond Node 24 (its built-in WebSocket), and everything it
 * needs comes in through options, so PCP embeds it as is. A target may be a
 * function, looked up for each stream: PCP's listeners come and go with
 * HTTPS, and a stream for a port that is not open is refused rather than sent
 * to whatever else listens there.
 */

export type ConnectorTarget = { host: string; port: number }

/** Where a stream goes, looked up for each one; null refuses it. */
export type ConnectorTargetSource =
  ConnectorTarget | (() => ConnectorTarget | null)

export type ConnectorState =
  "connecting" | "online" | "offline" | "unauthorized" | "stopped"

export type ConnectorStatus = {
  state: ConnectorState
  hostnames: string[]
  /** Why the last connection ended, in words for the owner. */
  lastError?: string
  /** When the next attempt is due, while offline. */
  retryAt?: Date
}

export type ConnectorOptions = {
  /** The connection key from the pcp.gg dashboard. */
  key: string
  relayUrl?: string
  /** PCP's HTTPS listener (its port 443, or 8443 in Docker). */
  https: ConnectorTargetSource
  /** PCP's HTTP listener (port 80, or 8080), for Let's Encrypt's challenge. */
  http: ConnectorTargetSource
  onStatus?: (status: ConnectorStatus) => void
  log?: (message: string) => void
  /** Identifies the connector to the relay; never carries anything personal. */
  client?: string
  /** For tests. */
  WebSocket?: typeof WebSocket
  backoff?: { firstMs: number; maxMs: number }
  pingIntervalMs?: number
  /** How long the relay may take to accept the WebSocket. */
  openTimeoutMs?: number
  /** How long a closing WebSocket may wait for the relay's close frame. */
  closeTimeoutMs?: number
}

export type Connector = {
  status(): ConnectorStatus
  stop(): Promise<void>
}

const CLOSE_MESSAGES: Record<number, string> = {
  [CloseCode.Unauthorized]:
    "pcp.gg did not accept this connection key. Copy a new one from your pcp.gg dashboard.",
  [CloseCode.Revoked]:
    "This connection key was replaced or removed on pcp.gg. Copy the new one from your dashboard.",
  [CloseCode.Replaced]:
    "Another PCP connected with the same key, so this one stepped aside.",
  [CloseCode.TryAgain]: "pcp.gg is restarting. Trying again shortly.",
  [CloseCode.Protocol]:
    "pcp.gg and this PCP did not understand each other. Update PCP.",
}

export function startConnector(options: ConnectorOptions): Connector {
  const WebSocketImpl = options.WebSocket ?? globalThis.WebSocket
  const relayUrl = options.relayUrl ?? DEFAULT_RELAY_URL
  const log = options.log ?? (() => {})
  const { firstMs, maxMs } = options.backoff ?? {
    firstMs: 1_000,
    maxMs: 60_000,
  }
  const pingIntervalMs = options.pingIntervalMs ?? 25_000
  const openTimeoutMs = options.openTimeoutMs ?? 30_000
  const closeTimeoutMs = options.closeTimeoutMs ?? 5_000

  let status: ConnectorStatus = { state: "connecting", hostnames: [] }
  let stopped = false
  let attempt = 0
  /** The socket in use, with the way to give it up; null between attempts. */
  let current: { close(code?: number, reason?: string): void } | null = null
  let retryTimer: NodeJS.Timeout | undefined
  let stopping: Promise<void> | null = null
  let stoppedResolve: (() => void) | null = null

  const setStatus = (next: ConnectorStatus) => {
    status = next
    options.onStatus?.(next)
  }

  const scheduleRetry = (lastError: string) => {
    attempt += 1
    const ceiling = Math.min(maxMs, firstMs * 2 ** Math.min(attempt - 1, 16))
    const delay = Math.round(ceiling / 2 + Math.random() * (ceiling / 2))
    const retryAt = new Date(Date.now() + delay)
    setStatus({ state: "offline", hostnames: [], lastError, retryAt })
    retryTimer = setTimeout(connect, delay)
  }

  const connect = () => {
    if (stopped) {
      return
    }

    setStatus({ ...status, state: "connecting", retryAt: undefined })

    const socket = new WebSocketImpl(relayUrl)
    socket.binaryType = "arraybuffer"

    let ready = false
    /**
     * Set once this socket is done with: its tunnel is closed and what comes
     * next is decided. Anything the socket does after that (a close that
     * arrives a quarter of an hour later over a dead line, a late message) is
     * ignored, so it can never touch the attempt that replaced it.
     */
    let ended = false
    let lastHeard = Date.now()
    let pingTimer: NodeJS.Timeout | undefined
    let closeTimer: NodeJS.Timeout | undefined
    const openTimer = setTimeout(() => {
      log("pcp.gg did not answer; trying again")
      end(undefined, "Could not reach pcp.gg. Is this computer online?")
      abandon()
    }, openTimeoutMs)

    const mux = new Mux(
      {
        send: (frame) => socket.send(frame),
        bufferedAmount: () => socket.bufferedAmount,
      },
      {
        role: "acceptor",
        onStream: (stream, meta) => {
          const source = meta.port === "https" ? options.https : options.http
          const target = typeof source === "function" ? source() : source

          if (!target) {
            stream.destroy(new Error(`PCP's ${portName(meta.port)} is closed`))
            return
          }

          const local = net.connect({ ...target, allowHalfOpen: true })
          local.setNoDelay(true)
          local.on("error", (error) => {
            log(
              `Could not reach PCP's ${portName(meta.port)}: ${error.message}`,
            )
          })
          bridge(stream, local)
        },
      },
    )

    /**
     * Decides what follows this socket, once: stopped, unauthorized, or
     * offline with the next attempt scheduled. `code` is the close code when
     * the relay's close arrived; `why` stands in when it did not.
     */
    const end = (code: number | undefined, why?: string) => {
      if (ended) {
        return
      }

      ended = true
      clearTimeout(openTimer)
      clearInterval(pingTimer)
      clearTimeout(closeTimer)
      mux.close("pcp.gg connection closed")

      if (current === handle) {
        current = null
      }

      if (stopped) {
        setStatus({ state: "stopped", hostnames: [] })
        stoppedResolve?.()
        return
      }

      const message =
        (code === undefined ? undefined : CLOSE_MESSAGES[code]) ??
        why ??
        (ready
          ? "The connection to pcp.gg dropped."
          : "Could not reach pcp.gg. Is this computer online?")

      if (code !== undefined && FINAL_CLOSE_CODES.has(code)) {
        log(message)
        setStatus({ state: "unauthorized", hostnames: [], lastError: message })
        return
      }

      log(`${message} Retrying.`)
      scheduleRetry(message)
    }

    /**
     * Gives the socket up without waiting for anything from the relay. Node's
     * WebSocket has no way to drop its connection at once: close() starts the
     * closing handshake, which over a dead line never finishes, so the
     * socket is left to the operating system and its events to `ended`.
     */
    const abandon = () => {
      try {
        socket.close()
      } catch {
        // Already closing or closed.
      }
    }

    /**
     * Closes with the handshake, for as long as `closeTimeoutMs`; past that
     * the socket counts as closed whether the relay answered or not.
     */
    const closeGracefully = (code?: number, reason?: string) => {
      if (ended) {
        return
      }

      clearTimeout(closeTimer)
      closeTimer = setTimeout(() => end(code), closeTimeoutMs)

      try {
        socket.close(code, reason)
      } catch {
        end(code)
      }
    }

    const handle = { close: closeGracefully }
    current = handle

    socket.addEventListener("open", () => {
      if (ended) {
        abandon()
        return
      }

      clearTimeout(openTimer)
      lastHeard = Date.now()
      socket.send(
        JSON.stringify({
          type: "hello",
          protocol: PROTOCOL_VERSION,
          token: options.key,
          client: options.client ?? "pcp-gg-connector",
        }),
      )

      pingTimer = setInterval(() => {
        if (Date.now() - lastHeard > pingIntervalMs * 2.5) {
          // Over a dead line no close event comes until TCP gives up, which
          // takes many minutes: go offline and retry now.
          log("pcp.gg stopped answering; reconnecting")
          end(undefined, "pcp.gg stopped answering.")
          abandon()
          return
        }

        socket.send('{"type":"ping"}')
      }, pingIntervalMs)
    })

    socket.addEventListener("message", (event: MessageEvent) => {
      if (ended) {
        return
      }

      lastHeard = Date.now()

      if (typeof event.data !== "string") {
        try {
          mux.receive(new Uint8Array(event.data as ArrayBuffer))
        } catch (error) {
          log(`Tunnel error: ${(error as Error).message}`)
          closeGracefully(CloseCode.Protocol, "Protocol error")
        }
        return
      }

      const message = parseRelayMessage(event.data)

      if (message?.type === "ready") {
        ready = true
        attempt = 0
        log(`Online at ${message.hostnames.join(", ")}`)
        setStatus({ state: "online", hostnames: message.hostnames })
      }
    })

    socket.addEventListener("error", () => {
      // A close event always follows, and carries what there is to say.
    })

    socket.addEventListener("close", (event: CloseEvent) => {
      end(event.code)
    })
  }

  connect()

  return {
    status: () => status,
    stop: () => {
      if (stopping) {
        return stopping
      }

      stopped = true
      clearTimeout(retryTimer)

      if (!current) {
        setStatus({ state: "stopped", hostnames: [] })
        stopping = Promise.resolve()
        return stopping
      }

      const socket = current
      stopping = new Promise<void>((resolve) => {
        stoppedResolve = resolve
        socket.close(1000, "Stopped")
      })
      return stopping
    },
  }
}

function portName(port: TunnelPort): string {
  return port === "https" ? "HTTPS port" : "HTTP port"
}
