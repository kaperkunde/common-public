import domino from "@mixmark-io/domino"
import HTMLParser from "@mixmark-io/domino/lib/HTMLParser.js"

/**
 * Bounds on a page before and after it is parsed. A page is untrusted, and
 * several steps of the parser and of turndown take time that grows with the
 * square of its size: long runs of white space, formatting elements never
 * closed, deep nesting. Each is cut off here, far beyond what an ordinary
 * page holds, so an ordinary page reads the same with or without this.
 *
 * A page also hides things, and a caller takes those out by looking at the
 * tree. So a bound may leave something out or read less of a page, but never
 * moves it out of the element that holds it.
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
/**
 * Elements open at once; a page that goes further is read only up to there.
 * domino, past 512, puts an element beside the one it belongs in, which would
 * take it out of a hidden one.
 */
export const MAX_OPEN_ELEMENTS = 500
/** Later <html> and <body> tags whose attributes are still read after a cut. */
const MAX_ROOT_TAGS = 100

const ELEMENT = 1
const TEXT = 3

const TOO_DEEP = Symbol("too deep")

export type Parsed = {
  document: Document
  /** Elements the parser had not finished when it stopped early. */
  unfinished: ReadonlySet<Node>
}

/**
 * The document, or as much of it as was read within the bounds: what comes
 * after is left out.
 */
export function parseDocument(html: string): Parsed {
  // Only the parser knows how many elements it holds open, which is not how
  // deep the tree is. Watched for this parse alone: it runs in one go.
  const stack = HTMLParser.ElementStack.prototype
  const push = stack.push
  let open: Node[] | undefined

  stack.push = function (element) {
    push.call(this, element)
    open = this.elements

    if (open.length > MAX_OPEN_ELEMENTS) throw TOO_DEEP
  }

  let cut: boolean
  const parser = domino.createIncrementalHTMLParser()
  const document = parser.document() as Document & { _nextnid?: number }

  try {
    parser.end(html)

    const until = Date.now() + PARSE_BUDGET_MS
    let steps = 0

    cut = parser.process(
      () =>
        (document._nextnid ?? 0) > MAX_NODES ||
        (++steps % 256 === 0 && Date.now() > until),
    )
  } catch (error) {
    if (error !== TOO_DEEP) throw error
    cut = true
  } finally {
    stack.push = push
  }

  // Better no answer than one without the bound.
  if (!open) throw new Error("This version of domino is not supported.")

  if (cut) addRootAttributes(document, html)

  return { document, unfinished: new Set(cut ? open : []) }
}

/**
 * A later <html> or <body> tag adds its attributes to the first one, "hidden"
 * among them, and a page cut off may not have been read that far.
 */
function addRootAttributes(document: Document, html: string): void {
  let seen = 0

  for (const [tag, name] of html.matchAll(/<(html|body)\b[^<>]*>/gi)) {
    if (++seen > MAX_ROOT_TAGS) break

    const own = domino.createDocument(tag)
    const root = name!.toLowerCase() === "html"
    const from = root ? own.documentElement : own.body
    const to = root ? document.documentElement : document.body

    for (const attribute of from ? Array.from(from.attributes) : []) {
      if (to && !to.hasAttribute(attribute.name)) {
        to.setAttribute(attribute.name, attribute.value)
      }
    }
  }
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

/**
 * Takes out the elements `unwanted` names, and all below MAX_OPEN_ELEMENTS:
 * the tree can be deeper than the elements the parser held open, and what the
 * parser moved up from there is no longer in what held it.
 */
export function removeElements(
  root: Node,
  unwanted: (element: Element) => boolean,
): void {
  let depth = 0
  const left = () => {
    depth--
  }
  let at: Node | null = root.firstChild

  while (at) {
    if (at.nodeType === ELEMENT) {
      const element = at as Element

      if (depth >= MAX_OPEN_ELEMENTS || unwanted(element)) {
        const parent: Node = at.parentNode!
        const next = after(at, root, left)

        parent.removeChild(element)
        at = next
        continue
      }

      if (at.firstChild) {
        depth++
        at = at.firstChild
        continue
      }
    }

    at = after(at, root, left)
  }
}

/**
 * Puts a copy of the tree in its place, without the elements `drop` says and
 * what is in them. A copy, since domino takes time in proportion to a node's
 * siblings to remove it, after querySelectorAll or in a tree already asked
 * for its childNodes.
 */
export function copyTree(
  document: Document,
  drop: (element: Element) => boolean = () => false,
): void {
  const root = document.documentElement
  if (!root) return

  if (drop(root)) {
    document.removeChild(root)
    return
  }

  const copy = root.cloneNode(false)
  let into: Node = copy
  const left = () => {
    into = into.parentNode!
  }
  let at: Node | null = root.firstChild

  while (at) {
    if (at.nodeType === ELEMENT && drop(at as Element)) {
      at = after(at, root, left)
      continue
    }

    const node = at.cloneNode(false)
    into.appendChild(node)

    if (at.firstChild) {
      into = node
      at = at.firstChild
    } else {
      at = after(at, root, left)
    }
  }

  document.replaceChild(copy, root)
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
