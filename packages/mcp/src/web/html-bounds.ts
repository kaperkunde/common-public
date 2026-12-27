import domino from "@mixmark-io/domino"

/**
 * Bounds on a page before and after it is parsed. A page is untrusted, and
 * several steps of the parser and of turndown take time that grows with the
 * square of its size: long runs of white space, formatting elements never
 * closed, deep nesting. Each is cut off here, far beyond what an ordinary
 * page holds, so an ordinary page reads the same with or without this.
 */

/** Nodes the parser makes before it stops reading the page. */
export const MAX_NODES = 250_000
/** How long the parser reads before it stops. */
export const PARSE_BUDGET_MS = 1_500
/** Elements inside one another; what is deeper is kept as plain text. */
export const MAX_DEPTH = 100
/**
 * The depth allowed on a page where much is nested deep, since turndown reads
 * a node's text once for every element around it.
 */
export const CROWDED_DEPTH = 32
/** Nodes times depth (a text counting once more per 50 characters) of such a page. */
const MAX_DEPTH_WORK = 4_000_000
/** List items and quotes inside one another, which indent every line. */
export const MAX_INDENT_DEPTH = 16
/** White space characters in a row, line breaks counted. */
export const MAX_SPACE_RUN = 1_000
/** A title or an image's alt: a longer run of white space becomes a space. */
const MAX_ATTRIBUTE_SPACE_RUN = 20
/** Characters of link and image addresses in all, the base address included. */
export const MAX_ADDRESS_CHARS = 4 * 1024 * 1024
/** Templates past this many are read as ordinary unknown elements. */
const MAX_TEMPLATES = 500

const ELEMENT = 1
const TEXT = 3

/**
 * The document, or as much of it as was read within the bounds: what comes
 * after is left out.
 */
export function parseDocument(html: string): Document {
  // Templates nested thousands deep end the parser's stack.
  const source =
    (html.match(/<template/gi)?.length ?? 0) > MAX_TEMPLATES
      ? html.replace(/<(\/?)template/gi, "<$1x-template")
      : html
  const parser = domino.createIncrementalHTMLParser()

  parser.end(source)

  const document = parser.document() as Document & { _nextnid?: number }
  const until = Date.now() + PARSE_BUDGET_MS
  let steps = 0

  parser.process(
    () =>
      (document._nextnid ?? 0) > MAX_NODES ||
      (++steps % 256 === 0 && Date.now() > until),
  )

  return document
}

/** The element after `node`'s subtree, in document order, inside `root`. */
function after(node: Node, root: Node, left: (element: Node) => void) {
  let at: Node | null = node

  while (at && at !== root) {
    if (at.nextSibling) return at.nextSibling
    at = at.parentNode
    if (at && at !== root) left(at)
  }

  return null
}

const BREAKS = new Set(
  "ADDRESS ARTICLE ASIDE BLOCKQUOTE BR DD DIV DL DT FIGURE FOOTER H1 H2 H3 H4 H5 H6 HEADER HR LI MAIN NAV OL P PRE SECTION TABLE TD TH TR UL".split(
    " ",
  ),
)

/** What a subtree says, with a space where a block ends. */
function textOf(root: Node): string {
  const parts: string[] = []
  const left = (element: Node) => {
    if (BREAKS.has(element.nodeName)) parts.push(" ")
  }
  let at: Node | null = root.firstChild

  while (at) {
    if (at.nodeType === TEXT) parts.push((at as Text).data)

    if (at.firstChild) {
      at = at.firstChild
    } else {
      left(at)
      at = after(at, root, left)
    }
  }

  return parts.join("")
}

/**
 * The elements inside `root`, in document order; `visit` answers whether to
 * go on inside one, and may take it out. Without querySelectorAll, after
 * which domino takes time in proportion to its siblings to remove a node.
 */
export function eachElement(
  root: Node,
  visit: (element: Element) => boolean,
): void {
  const left = () => {}
  let at: Node | null = root.firstChild

  while (at) {
    const next: Node | null = after(at, root, left)
    const inside = at.nodeType === ELEMENT && visit(at as Element)

    at = (inside && at.firstChild) || next
  }
}

const indents = (node: Node) =>
  node.nodeName === "LI" || node.nodeName === "BLOCKQUOTE"

/** How much of the page is nested deep, up to where it stops mattering. */
function depthWork(root: Node): number {
  let depth = 0
  let work = 0
  const left = () => {
    depth--
  }
  let at: Node | null = root.firstChild

  while (at && work <= MAX_DEPTH_WORK) {
    const length = at.nodeType === TEXT ? (at as Text).data.length : 0

    work += Math.min(depth, MAX_DEPTH) * (1 + length / 50)

    if (at.firstChild) {
      depth++
      at = at.firstChild
    } else {
      at = after(at, root, left)
    }
  }

  return work
}

/** Keeps only the text of what is nested too deep. Never recurses. */
export function flattenDeep(document: Document): void {
  const root = document.documentElement
  if (!root) return

  const limit = depthWork(root) > MAX_DEPTH_WORK ? CROWDED_DEPTH : MAX_DEPTH
  let depth = 0
  let indent = 0
  const left = (element: Node) => {
    depth--
    if (indents(element)) indent--
  }
  let at: Node | null = root.firstChild

  while (at) {
    if (at.nodeType === ELEMENT && at.firstChild) {
      const deeper = indents(at) ? indent + 1 : indent

      if (depth + 1 < limit && deeper <= MAX_INDENT_DEPTH) {
        depth++
        indent = deeper
        at = at.firstChild
        continue
      }

      at.textContent = textOf(at)
    }

    at = after(at, root, left)
  }
}

/**
 * Resolves a link or image address against the page's, within a total: many
 * short relative addresses on a long one would otherwise make a huge page.
 */
export function boundAddresses(base: string) {
  let used = 0

  return (value: string | null, allowed: Set<string>): string | null => {
    if (!value?.trim() || used > MAX_ADDRESS_CHARS) return null

    try {
      const url = new URL(value.trim(), base)
      if (!allowed.has(url.protocol)) return null

      const address = url.toString()
      used += address.length

      return used > MAX_ADDRESS_CHARS ? null : address
    } catch {
      return null
    }
  }
}

/**
 * A code block as turndown reads it, its text alone, so nothing inside it is
 * worked on for an answer that is thrown away.
 */
function plainCodeBlock(pre: Node): void {
  const code = pre.firstChild
  if (code?.nodeName !== "CODE") return

  const text = code.textContent ?? ""
  if (!/\S/.test(text)) return

  while (pre.lastChild && pre.lastChild !== code) {
    pre.removeChild(pre.lastChild)
  }

  if (code.firstChild?.nodeType !== TEXT || code.firstChild.nextSibling) {
    code.textContent = text
  }
}

function trimAttribute(element: Element, name: string): void {
  const value = element.getAttribute(name)
  if (!value) return

  const trimmed = value.replace(/\s+/g, (run) =>
    run.length > MAX_ATTRIBUTE_SPACE_RUN ? " " : run,
  )

  if (trimmed !== value) element.setAttribute(name, trimmed)
}

/**
 * Cuts long runs of white space, across elements too, since turndown joins
 * what they hold before it trims.
 */
export function tidyText(root: Node): void {
  /** White space since the last thing that shows. */
  let run = 0
  const left = () => {}
  let at: Node | null = root.firstChild

  while (at) {
    if (at.nodeType === TEXT) {
      const node = at as Text
      const data = node.data
      const text = data.replace(/\s+/g, (space, offset: number) =>
        space.slice(0, Math.max(0, MAX_SPACE_RUN - (offset === 0 ? run : 0))),
      )
      const end = text.trimEnd().length

      run = end === 0 ? run + text.length : text.length - end
      if (text !== data) node.data = text
    } else if (at.nodeType === ELEMENT) {
      const element = at as Element

      if (at.nodeName === "BR") {
        // "  \n" in the answer.
        if (run + 3 > MAX_SPACE_RUN) {
          const next = after(at, root, left)
          at.parentNode?.removeChild(at)
          at = next
          continue
        }

        run += 3
      } else if (at.nodeName === "IMG" || at.nodeName === "HR") {
        run = 0
      } else if (at.nodeName === "PRE") {
        plainCodeBlock(at)
      }

      trimAttribute(element, "title")
      trimAttribute(element, "alt")
    }

    at = at.firstChild ?? after(at, root, left)
  }
}
