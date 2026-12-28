import TurndownService from "turndown"

import {
  boundAddresses,
  copyTree,
  eachElement,
  flattenDeep,
  parseDocument,
  removeElements,
  tidyText,
} from "./html-bounds"
import { CHARSET_SNIFF_BYTES, MAX_TITLE_CHARS } from "./limits"

/**
 * What an assistant is given of a page: the bytes decoded with the charset
 * the page declares, HTML as Markdown (what an assistant reads best, and a
 * fraction of the size), and the text a part at a time.
 *
 * HTML is parsed into a document that is never rendered: no script runs and
 * nothing it links to is loaded. Scripts, styles, frames and embedded
 * objects are dropped before conversion, and links and images are made
 * absolute against the address the page came from, so they still work out
 * of context.
 */

const DROPPED = new Set(
  "script style noscript template iframe frame frameset object embed applet svg canvas link meta base head".split(
    " ",
  ),
)

const LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:"])
const IMAGE_PROTOCOLS = new Set(["http:", "https:"])

export function isHtml(type: string): boolean {
  return type === "text/html" || type === "application/xhtml+xml"
}

/** For an answer without a content type: whether it reads as HTML. */
export function looksLikeHtml(bytes: Uint8Array): boolean {
  const start = latin1(bytes, 512)
    .replace(/^\ufeff/, "")
    .trimStart()
    .toLowerCase()

  return start.startsWith("<!doctype html") || start.startsWith("<html")
}

function charsetOf(contentType: string): string | null {
  return /;\s*charset\s*=\s*"?([^";\s]+)/i.exec(contentType)?.[1] ?? null
}

function latin1(bytes: Uint8Array, length: number): string {
  return Buffer.from(
    bytes.buffer,
    bytes.byteOffset,
    Math.min(length, bytes.byteLength),
  ).toString("latin1")
}

function sniffMetaCharset(bytes: Uint8Array): string | null {
  const head = latin1(bytes, CHARSET_SNIFF_BYTES)

  return /<meta[^>]+charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(head)?.[1] ?? null
}

function decoderFor(label: string): TextDecoder {
  try {
    return new TextDecoder(label)
  } catch {
    // A charset the runtime does not know: UTF-8 is the likeliest truth.
    return new TextDecoder("utf-8")
  }
}

/**
 * Text from an answer's bytes: a byte order mark first, then the charset in
 * the content type, then, for HTML, a <meta charset>, then UTF-8. Bytes
 * that do not decode become U+FFFD rather than an error.
 */
export function decodeBody(
  bytes: Uint8Array,
  contentType: string,
  html: boolean,
): string {
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return decoderFor("utf-16be").decode(bytes)
  }

  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return decoderFor("utf-16le").decode(bytes)
  }

  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return decoderFor("utf-8").decode(bytes)
  }

  const label =
    charsetOf(contentType) ?? (html ? sniffMetaCharset(bytes) : null)

  return decoderFor(label ?? "utf-8").decode(bytes)
}

/**
 * turndown's own rules for inline code and list items, with the same output,
 * written again because theirs take time that grows with the square: a regular
 * expression over a code span's text, and a search of the list for each item.
 */
function addLinearRules(service: TurndownService): void {
  service.addRule("linearCode", {
    filter: (node) =>
      node.nodeName === "CODE" &&
      !(
        node.parentNode?.nodeName === "PRE" &&
        !node.previousSibling &&
        !node.nextSibling
      ),
    replacement: (content) => {
      if (!content) return ""

      const text = content.replace(/\r?\n|\r/g, " ")
      const space =
        text.startsWith("`") ||
        text.endsWith("`") ||
        (text.startsWith(" ") && text.endsWith(" ") && /[^ ]/.test(text))
          ? " "
          : ""
      const runs = new Set(text.match(/`+/g))
      let fence = "`"

      while (runs.has(fence)) fence += "`"

      return fence + space + text + space + fence
    },
  })

  const positions = new WeakMap<Node, Map<Node, number>>()

  function positionIn(list: Element, item: Node): number {
    let found = positions.get(list)

    if (!found) {
      found = new Map()

      for (let at = list.firstElementChild; at; at = at.nextElementSibling) {
        found.set(at, found.size)
      }

      positions.set(list, found)
    }

    return found.get(item) ?? 0
  }

  service.addRule("linearListItem", {
    filter: "li",
    replacement: (content, node, options) => {
      const parent = node.parentNode as Element
      let prefix = `${options.bulletListMarker}   `

      if (parent.nodeName === "OL") {
        const start = parent.getAttribute("start")
        const index = positionIn(parent, node)

        prefix = `${start ? Number(start) + index : index + 1}.  `
      }

      const paragraph = content.endsWith("\n")
      let from = 0
      let to = content.length

      while (content[from] === "\n") from++
      while (to > from && content[to - 1] === "\n") to--

      const text = content.slice(from, to) + (paragraph ? "\n" : "")

      return (
        prefix +
        text.replace(/\n/g, `\n${" ".repeat(prefix.length)}`) +
        (node.nextSibling ? "\n" : "")
      )
    },
  })
}

let service: TurndownService | null = null

function turndown(): TurndownService {
  if (service) {
    return service
  }

  service = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
    emDelimiter: "*",
    hr: "---",
  })
  // An icon with no words gives "[](https://…)": noise, not a link to read.
  service.addRule("emptyLink", {
    filter: (node) =>
      node.nodeName === "A" &&
      !node.textContent?.trim() &&
      !node.querySelector("img"),
    replacement: () => "",
  })
  service.remove(["script", "style", "noscript", "template"])
  addLinearRules(service)

  return service
}

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim()
}

export type MarkdownOptions = {
  /**
   * Whether to leave an element out, with all it holds: what a page does not
   * show, say. Asked once of each element left after scripts, styles, frames
   * and the like are gone, in document order, so a parent before its
   * children, and never of what is in an element it has dropped. The element
   * is in the page as parsed, with all of its text, what is yet to be asked
   * about included; read it, don't change it. `cut` is true of an element
   * the page was not read to the end of, past a bound: its text may be only
   * a part.
   */
  drop?: (element: Element, info: { cut: boolean }) => boolean
  /**
   * Takes more out of the parsed page before it is converted, after `drop`.
   * Removing many elements one by one takes time that grows with the square
   * of their number; `drop` does not.
   */
  prune?: (doc: Document) => void
}

export function htmlToMarkdown(
  html: string,
  baseUrl: string,
  { drop, prune }: MarkdownOptions = {},
): { title: string | null; markdown: string } {
  const { document: doc, unfinished } = parseDocument(html)
  const title = collapse(doc.title ?? "").slice(0, MAX_TITLE_CHARS) || null
  removeElements(doc, (element) => DROPPED.has(element.localName.toLowerCase()))

  if (drop) {
    copyTree(doc, (element) => drop(element, { cut: unfinished.has(element) }))
  }

  if (prune) {
    prune(doc)
    copyTree(doc)
  }

  flattenDeep(doc)

  const resolve = boundAddresses(baseUrl)

  eachElement(doc, (element) => {
    const name = element.localName.toLowerCase()

    if (name === "a" && element.hasAttribute("href")) {
      const href = resolve(element.getAttribute("href"), LINK_PROTOCOLS)

      if (href) {
        element.setAttribute("href", href)
      } else {
        // javascript: and the like: keep the words, drop the target.
        element.removeAttribute("href")
      }
    } else if (name === "img") {
      const src = resolve(element.getAttribute("src"), IMAGE_PROTOCOLS)

      if (src) {
        element.setAttribute("src", src)
      } else {
        // A data: image is bytes an assistant cannot use; its alt is words.
        const alt = collapse(element.getAttribute("alt") ?? "")
        element.parentNode?.replaceChild(doc.createTextNode(alt), element)
        return false
      }
    }

    return true
  })

  const root = doc.body ?? doc.documentElement

  if (root) tidyText(root)

  const markdown = root ? turndown().turndown(root) : ""

  return {
    title,
    markdown: markdown
      // Tried at the start of a run only: else its time grows with the square.
      .replace(/(?<![ \t])[ \t]+$/gm, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  }
}

/**
 * One part of a long text, in UTF-16 code units (what start_index counts),
 * never ending between the two halves of a surrogate pair.
 */
export function sliceText(
  text: string,
  start: number,
  max: number,
): { part: string; start: number; end: number; total: number } {
  const total = text.length
  const from = Math.min(start, total)
  let end = Math.min(from + max, total)

  if (end < total && /[\uD800-\uDBFF]/.test(text[end - 1] ?? "")) {
    end -= 1
  }

  return { part: text.slice(from, end), start: from, end, total }
}
