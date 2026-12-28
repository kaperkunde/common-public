import { readCapped } from "@kaperkunde/security/net"

import {
  discard,
  failure,
  statusFailure,
  thrownFailure,
  type Send,
  type WebAnswer,
  type WebFailure,
} from "./answer"
import { decodeBody, htmlToMarkdown, isHtml, looksLikeHtml } from "./html"
import { PAGE_MAX_BYTES, PAGE_MAX_REDIRECTS, PAGE_TIMEOUT_MS } from "./limits"
import { publicSend } from "./search"
import { HIDDEN } from "./text"

const REDIRECTS = new Set([301, 302, 303, 307, 308])
const PORTS = new Set(["", "80", "443"])
const ACCEPT = "text/html, application/xhtml+xml, text/plain;q=0.9"

export type Page = {
  /** The address the page came from, redirects followed. */
  url: string
  title: string | null
  /** HTML as Markdown, plain text as it is. */
  text: string
  /** Only the first maxBytes of the page were read. */
  truncated: boolean
}

export type ReadPageOptions = {
  userAgent: string
  /**
   * Default: publicFetch, which reaches public addresses only. A `send` of
   * your own has to check addresses itself.
   */
  send?: Send
  maxBytes?: number
  /** For the whole read, redirects included. */
  timeoutMs?: number
  /** Hosts never to reach (your own, say), asked of every redirect too. */
  refuseHost?: (host: string) => boolean
  signal?: AbortSignal
}

/** A host, with the port when it is not the scheme's own. */
function siteOf(url: URL): string {
  const host = url.hostname.toLowerCase().replace(/\.$/, "")

  return url.port ? `${host}:${url.port}` : host
}

function refusal(
  url: URL,
  refuseHost: ReadPageOptions["refuseHost"],
): WebFailure | null {
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return failure("refused", "Only http and https pages are read.")
  }

  if (url.username || url.password) {
    return failure("refused", "An address with credentials in it is not read.")
  }

  if (!PORTS.has(url.port)) {
    return failure("refused", "Only ports 80 and 443 are read.")
  }

  const host = url.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "")

  return refuseHost?.(host)
    ? failure("refused", `${host} is not read from here.`)
    : null
}

/**
 * One page as text: a GET with no cookies, redirects followed within its site
 * only, ports 80 and 443, HTML and plain text only, the bytes bounded. The
 * address and the page are untrusted input. Failures are answered, not thrown;
 * the caller's own abort throws.
 */
export async function readPage(
  url: string,
  {
    userAgent,
    send = publicSend,
    maxBytes = PAGE_MAX_BYTES,
    timeoutMs = PAGE_TIMEOUT_MS,
    refuseHost,
    signal,
  }: ReadPageOptions,
): Promise<WebAnswer<Page>> {
  signal?.throwIfAborted()

  let current: URL

  try {
    current = new URL(url)
  } catch {
    return failure("refused", "That is not a web address.")
  }

  const refused = refusal(current, refuseHost)

  if (refused) return refused

  const site = siteOf(current)
  const timeout = AbortSignal.timeout(timeoutMs)
  const abort = signal ? AbortSignal.any([signal, timeout]) : timeout

  for (let hop = 0; ; hop++) {
    current.hash = ""

    const who = current.hostname
    let response: Response
    let bytes: Buffer
    let truncated: boolean

    try {
      response = await send(current.toString(), {
        method: "GET",
        headers: { "user-agent": userAgent, accept: ACCEPT },
        signal: abort,
        redirect: "manual",
      })

      // A send that followed one anyway went where nothing was checked.
      if (response.redirected) {
        await discard(response)
        return failure("refused", `${who} redirected unchecked.`)
      }

      const location = REDIRECTS.has(response.status)
        ? response.headers.get("location")
        : null

      if (location !== null) {
        await discard(response)

        let next: URL

        try {
          next = new URL(location, current)
        } catch {
          return failure(
            "bad_answer",
            `${who} redirects to an address that cannot be read.`,
          )
        }

        const stopped = refusal(next, refuseHost)

        if (stopped) return stopped

        if (siteOf(next) !== site) {
          return failure(
            "refused",
            `${who} redirects to another site (${next.hostname}), which is not followed.`,
          )
        }

        if (hop >= PAGE_MAX_REDIRECTS) {
          return failure("refused", `${who} redirects too many times.`)
        }

        current = next
        continue
      }

      if (response.status < 200 || response.status >= 300) {
        await discard(response)
        return statusFailure(response, who)
      }

      const type =
        response.headers.get("content-type")?.split(";")[0]?.trim() ?? ""
      const kind = type.toLowerCase()

      if (kind && !isHtml(kind) && kind !== "text/plain") {
        await discard(response)
        return failure("bad_answer", `${who} did not answer a page of text.`)
      }

      ;({ bytes, truncated } = await readCapped(response, maxBytes))
    } catch (error) {
      if (signal?.aborted) throw error

      return thrownFailure(error, who, timeoutMs)
    }

    const contentType = response.headers.get("content-type") ?? ""
    const type = contentType.split(";")[0]!.trim().toLowerCase()
    const html = isHtml(type) || (type === "" && looksLikeHtml(bytes))

    if (type === "" && !html) {
      return failure("bad_answer", `${who} did not answer a page of text.`)
    }

    let title: string | null = null
    let text = decodeBody(bytes, contentType, html)

    if (html) {
      try {
        ;({ title, markdown: text } = htmlToMarkdown(text, current.toString()))
      } catch {
        return failure("bad_answer", `The page at ${who} could not be read.`)
      }
    }

    return {
      ok: true,
      value: {
        url: current.toString(),
        title: title?.replace(HIDDEN, "") || null,
        text: text.replace(HIDDEN, ""),
        truncated,
      },
    }
  }
}
