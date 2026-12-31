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

/**
 * How a connection ended, to find out why connections drop. Only counts and
 * times: never the key, a name, an address or anything that passed through.
 */
export type ConnectionEnd = {
  /**
   * `closed`: the socket closed. `silent`: it stayed open, but nothing came
   * from the relay any more. `timeout`: the attempt never got as far as ready.
   */
  reason: "closed" | "silent" | "timeout"
  /** The WebSocket close code, when it closed. */
  code?: number
  /** Whether the relay had said it was ready. */
  wasOnline: boolean
  /** Since the relay last sent anything, or since dialling if it never did. */
  silentMs: number
  /** Streams that were open, and ended with it. They are never replayed. */
  streams: number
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
  /** Called when a connection or an attempt ends, other than by `stop()`. */
  onConnectionEnd?: (end: ConnectionEnd) => void
  log?: (message: string) => void
  /** Identifies the connector to the relay; never carries anything personal. */
  client?: string
  /** For tests. */
  WebSocket?: typeof WebSocket
  backoff?: { firstMs: number; maxMs: number }
  /**
   * How often to ping the relay: 5 seconds by default. A connection is given
   * up after three pings with no word back, at the moment the fourth is due.
   */
  pingIntervalMs?: number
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

/** How long an attempt may take, from dialling to the relay's `ready`. */
const ATTEMPT_TIMEOUT_MS = 20_000
const PING_INTERVAL_MS = 5_000
/**
 * How many pings may go without a word from the relay. With the interval
 * above, a stall of up to 15 seconds is always sat out, and a dead connection
 * is given up within 20.
 */
const MAX_UNANSWERED_PINGS = 3
/** How long stopping waits for the relay to answer the close. */
const STOP_TIMEOUT_MS = 3_000

export function startConnector(options: ConnectorOptions): Connector {
  const WebSocketImpl = options.WebSocket ?? globalThis.WebSocket
  const relayUrl = options.relayUrl ?? DEFAULT_RELAY_URL
  const log = options.log ?? (() => {})
  const { firstMs, maxMs } = options.backoff ?? {
    firstMs: 1_000,
    maxMs: 60_000,
  }
  const pingIntervalMs = options.pingIntervalMs ?? PING_INTERVAL_MS

  let status: ConnectorStatus = { state: "connecting", hostnames: [] }
  let stopped = false
  let attempt = 0
  /** The connection in use, or being made; null between two attempts. */
  let current: { socket: WebSocket; end: () => void } | null = null
  let retryTimer: NodeJS.Timeout | undefined
  let stopTimer: NodeJS.Timeout | undefined
  let stopping: Promise<void> | undefined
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
    let ended = false
    let pingTimer: NodeJS.Timeout | undefined
    let unansweredPings = 0
    let heardAt = performance.now()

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
            // Nothing else listens to this stream, and an error nobody
            // listens for would end the process.
            stream.on("error", () => {})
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
     * Ends this connection, once: on the socket's close event, or without it
     * when the network is gone and it may never come. From then on nothing
     * the socket does counts, as another one may have taken its place.
     */
    const end = (reason: ConnectionEnd["reason"], code?: number) => {
      if (ended) {
        return
      }

      ended = true
      current = null
      clearInterval(pingTimer)
      clearTimeout(attemptTimer)
      const streams = mux.size
      mux.close("pcp.gg connection closed")

      if (stopped) {
        clearTimeout(stopTimer)
        setStatus({ state: "stopped", hostnames: [] })
        stoppedResolve?.()
        return
      }

      const silentMs = Math.round(performance.now() - heardAt)
      log(
        `Connection ended: ${reason}${code === undefined ? "" : ` (code ${code})`}, ` +
          `${silentMs} ms after the last word from pcp.gg, ${streams} streams open`,
      )

      try {
        options.onConnectionEnd?.({
          reason,
          code,
          wasOnline: ready,
          silentMs,
          streams,
        })
      } catch {
        // Diagnostics must never keep the connector from reconnecting.
      }

      const message =
        (code === undefined ? undefined : CLOSE_MESSAGES[code]) ??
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

    const giveUp = (reason: "silent" | "timeout") => {
      end(reason)
      socket.close()
    }

    // Limits the attempt, until the relay is ready; after that, pings do.
    const attemptTimer = setTimeout(() => giveUp("timeout"), ATTEMPT_TIMEOUT_MS)
    current = { socket, end: () => end("closed") }

    /**
     * Counts pings rather than time: when this process itself was held up,
     * one tick runs and then what arrived meanwhile is read, so a connection
     * that is fine is not taken for a dead one.
     */
    const ping = () => {
      if (ready && unansweredPings >= MAX_UNANSWERED_PINGS) {
        giveUp("silent")
        return
      }

      unansweredPings += 1
      socket.send('{"type":"ping"}')
    }

    socket.addEventListener("open", () => {
      if (ended) {
        return
      }

      socket.send(
        JSON.stringify({
          type: "hello",
          protocol: PROTOCOL_VERSION,
          token: options.key,
          client: options.client ?? "pcp-gg-connector",
        }),
      )

      pingTimer = setInterval(ping, pingIntervalMs)
    })

    socket.addEventListener("message", (event: MessageEvent) => {
      if (ended) {
        return
      }

      unansweredPings = 0
      heardAt = performance.now()

      if (typeof event.data !== "string") {
        try {
          mux.receive(new Uint8Array(event.data as ArrayBuffer))
        } catch (error) {
          log(`Tunnel error: ${(error as Error).message}`)
          socket.close(CloseCode.Protocol, "Protocol error")
        }
        return
      }

      const message = parseRelayMessage(event.data)

      if (message?.type === "ready") {
        ready = true
        attempt = 0
        clearTimeout(attemptTimer)
        log(`Online at ${message.hostnames.join(", ")}`)
        setStatus({ state: "online", hostnames: message.hostnames })
      }
    })

    socket.addEventListener("error", () => {
      // A close event follows, and carries what there is to say.
    })

    socket.addEventListener("close", (event: CloseEvent) =>
      end("closed", event.code),
    )
  }

  connect()

  return {
    status: () => status,
    stop: () => {
      stopped = true
      clearTimeout(retryTimer)

      if (!current) {
        setStatus({ state: "stopped", hostnames: [] })
        return Promise.resolve()
      }

      const { socket, end } = current
      stopping ??= new Promise<void>((resolve) => {
        stoppedResolve = resolve
        stopTimer = setTimeout(end, STOP_TIMEOUT_MS)
        socket.close(1000, "Stopped")
      })
      return stopping
    },
  }
}

function portName(port: TunnelPort): string {
  return port === "https" ? "HTTPS port" : "HTTP port"
}
