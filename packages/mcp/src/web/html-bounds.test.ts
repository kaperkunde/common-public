import { describe, expect, it, vi } from "vitest"

import { htmlToMarkdown, type MarkdownOptions } from "./html"
import {
  CROWDED_DEPTH,
  MAX_ADDRESS_CHARS,
  MAX_NODES,
  MAX_SPACE_RUN,
  PARSE_BUDGET_MS,
} from "./html-bounds"
import pages from "./ordinary-pages.json"

// A page is untrusted: none may hold the process for long, and an ordinary
// one reads as it did before there were bounds.

const BASE = "https://example.com/docs/page?x=1"
const read = (html: string) => htmlToMarkdown(html, BASE).markdown

/** `piece` repeated to about `size` characters. */
const fill = (piece: string, size: number) =>
  piece.repeat(Math.ceil(size / piece.length))
const each = (size: number, piece: (i: number) => string) =>
  Array.from({ length: Math.ceil(size / 16) }, (_, i) => piece(i)).join("")

const hostile: Record<string, (size: number) => string> = {
  "spaces in a pre": (n) => `<pre>a${" ".repeat(n)}b</pre>`,
  "non-breaking spaces": (n) => `<p>a${"\u00a0".repeat(n)}b</p>`,
  "spaces across elements": (n) => `<pre>a${fill("<b> </b>", n)}b</pre>`,
  "many line breaks": (n) => `<p>a${fill("<br>", n)}b</p>`,
  "code opening with a break": (n) =>
    `<p><code><br>${"a".repeat(n)}</code></p>`,
  "a code block with a tail": (n) =>
    `<pre><code>\n${fill("a ", n)}</code>\n</pre>`,
  "one Markdown character": (n) => `<p>${"*".repeat(n)}${"[".repeat(n / 2)}`,
  "one long line": (n) => `<p>${"a".repeat(n)}`,
  "formatting never closed": (n) => each(n, (i) => `<b id=${i}><p>x`),
  "links never closed": (n) => each(n, (i) => `<a href=${i}>x<p>`),
  "deep elements": (n) => fill("<div>", n),
  "deep lists": (n) => fill("<ul><li>x", n),
  "blank elements deep down": (n) => "<div>".repeat(98) + fill("<p> </p>", n),
  "formatted text deep down": (n) => "<span>".repeat(98) + fill("<i>a</i>", n),
  templates: (n) => fill("<template>", n),
  "scripts between words": (n) => fill("a<script></script>", n),
  comments: (n) => `<p>${fill("a<!---->", n)}`,
  "a huge ordered list": (n) => `<ol>${fill("<li>a", n)}`,
  "a huge table": (n) => `<table>${fill("<tr><td>a</td></tr>", n)}`,
  "many links": (n) => fill("<a href=#>x</a>", n),
  "many attributes": (n) =>
    `<p ${Array.from({ length: n / 8 }, (_, i) => `a${i}=1`).join(" ")}>x`,
}

const hides = (element: Element) => element.hasAttribute("hidden")

/** The two ways a caller takes out what a page hides. */
const WAYS: Array<[string, MarkdownOptions]> = [
  ["drop", { drop: hides }],
  [
    "prune",
    {
      prune: (doc) => {
        for (const element of Array.from(doc.querySelectorAll("[hidden]"))) {
          element.parentNode?.removeChild(element)
        }
      },
    },
  ],
]

function timed(html: string, options?: MarkdownOptions): number {
  const start = performance.now()
  htmlToMarkdown(html, BASE, options)

  return performance.now() - start
}

describe("a page made to be slow", () => {
  it.each(Object.entries(hostile))(
    "%s: time grows no faster than the page",
    (_name, page) => {
      const small = timed(page(500_000))
      const large = timed(page(2_000_000))

      // Four times the page: sixteen times the time, were it the square.
      expect(large).toBeLessThan(Math.max(small * 8, 4_000))
    },
    60_000,
  )

  it.each([
    "spaces across elements",
    "many line breaks",
    "links never closed",
    "scripts between words",
    "a huge table",
  ])(
    "%s: the same with a drop and a prune that find nothing",
    (name) => {
      const page = hostile[name]!

      for (const [, options] of WAYS) {
        const small = timed(page(500_000), options)
        const large = timed(page(2_000_000), options)

        expect(large).toBeLessThan(Math.max(small * 8, 6_000))
      }
    },
    60_000,
  )

  it("drops very many elements in time that grows with the page", () => {
    const page = (n: number) => `<div>${fill("<b hidden>a</b>x<br hidden>", n)}`
    const small = timed(page(500_000), { drop: hides })
    const large = timed(page(2_000_000), { drop: hides })

    expect(large).toBeLessThan(Math.max(small * 8, 4_000))
  }, 60_000)
})

describe.each(WAYS)("what a page hides, taken out by %s", (_way, options) => {
  const shown = (html: string) => htmlToMarkdown(html, BASE, options).markdown
  const HIDDEN = "<p hidden>SECRET</p><div hidden><p>SECRET</p></div>"

  it.each([5, 99, 101, 150, 499, 600, 5_000])("%i elements deep", (depth) => {
    for (const open of ["<div>", "<span>", "<font>"]) {
      const page = `<p>seen</p>${open.repeat(depth)}<p>deeper</p>${HIDDEN}`
      const markdown = shown(page)

      expect(markdown).toContain("seen")
      expect(markdown).not.toContain("SECRET")
    }
  })

  it.each([
    ["lists", "<ul><li>"],
    ["quotes", "<blockquote>"],
    ["tables", "<table><div>"],
  ])("in nested %s", (_name, open) => {
    for (const depth of [3, 17, 20, 60, 200, 700]) {
      expect(shown(`${open.repeat(depth)}seen${HIDDEN}`)).not.toContain(
        "SECRET",
      )
    }
  })

  it("inside a hidden element that holds the whole depth", () => {
    for (const depth of [101, 520, 2_000]) {
      for (const open of ["<div>", "<table><div>", "<b>", "<svg><g>"]) {
        const page = `<div hidden>${open.repeat(depth)}<p>SECRET</p>`

        expect(shown(page)).toBe("")
        expect(shown(`${"<div>".repeat(490)}${page}`)).toBe("")
      }
    }
  })

  it("in templates, many and nested", () => {
    for (const count of [1, 400, 600, 5_000]) {
      const nested = `a${"<template>".repeat(count)}</div></p>SECRET`
      const hidden = `<div hidden>${"<template></div>".repeat(count)}SECRET`

      expect(shown(nested)).toBe("a")
      expect(shown(hidden)).not.toContain("SECRET")
    }
  })

  it("on a page past the node bound", () => {
    const filler = "<i></i>".repeat(MAX_NODES)

    expect(shown(`<p>seen</p><div hidden>${filler}SECRET`)).toBe("seen")
  }, 30_000)

  it("on a page past the parse time", () => {
    let calls = 0
    const now = vi
      .spyOn(Date, "now")
      .mockImplementation(() => calls++ * PARSE_BUDGET_MS * 2)

    try {
      const page = `<p>seen</p><div hidden>${"<p>SECRET</p>".repeat(2_000)}`

      expect(shown(page)).toBe("seen")
    } finally {
      now.mockRestore()
    }
  })

  it("past the white space, depth work and address bounds", () => {
    const space = "\u00a0".repeat(MAX_SPACE_RUN * 2)
    const crowded = "<div>".repeat(CROWDED_DEPTH * 2)
    const many = "<p><em>a</em></p>".repeat(40_000)

    expect(shown(`<p hidden>${space}SECRET</p>seen`)).toBe("seen")
    expect(shown(`${crowded}${many}${HIDDEN}`)).not.toContain("SECRET")
    expect(shown(`${"<a href=#b>x</a>".repeat(2_000)}${HIDDEN}`)).not.toContain(
      "SECRET",
    )
  })

  it("when the body is hidden past where the page was read to", () => {
    const page = `<p>SECRET</p>${"<div>".repeat(600)}<body hidden>`

    expect(shown(page)).toBe("")
  })
})

describe("drop", () => {
  it("is asked once of each element, parents first, and not inside", () => {
    const asked: string[] = []

    htmlToMarkdown(
      "<div><p>a<b>b</b></p></div><i>c</i><script></script>",
      BASE,
      {
        drop: (element) => {
          asked.push(element.localName)
          return element.localName === "p"
        },
      },
    )

    expect(asked).toEqual(["html", "body", "div", "p", "i"])
  })

  it("sees an element's text and whether it was read to its end", () => {
    const seen: Array<[string | null, boolean]> = []
    const drop: MarkdownOptions["drop"] = (element, { cut }) => {
      if (element.localName === "code") seen.push([element.textContent, cut])
      return false
    }

    htmlToMarkdown("<code>a<b>b</b></code>", BASE, { drop })
    htmlToMarkdown(`<code>{"a":${"<i>".repeat(600)}`, BASE, { drop })

    expect(seen).toEqual([
      ["ab", false],
      ['{"a":', true],
    ])
  })

  it("runs before prune, and can leave the whole page out", () => {
    expect(
      htmlToMarkdown("<p>a</p>", BASE, {
        drop: (element) => element.localName === "html",
      }).markdown,
    ).toBe("")
  })
})

describe("the bounds", () => {
  it("cuts a run of white space and keeps what is around it", () => {
    expect(read(`<p>a${"\u00a0".repeat(MAX_SPACE_RUN * 3)}b`)).toBe(
      `a${"\u00a0".repeat(MAX_SPACE_RUN)}b`,
    )
  })

  it("keeps the words of what is nested too deep", () => {
    expect(read(`${"<div>".repeat(300)}<p>one</p><p>two</p>`)).toBe("one two")
    expect(read(`a${"<div>".repeat(2_000)}b`)).toBe("a")
    expect(read(`${"<ul><li>".repeat(40)}x`)).toContain("x")
  })

  it("keeps less depth on a page where much is deep", () => {
    const deep = "<div>".repeat(CROWDED_DEPTH * 2)
    const page = `${deep}${"<p><em>a</em></p>".repeat(40_000)}`

    expect(read(page).slice(0, 10)).toBe("a a a a a ")
  })

  it("stops resolving addresses past their total", () => {
    const base = `https://example.com/${"a".repeat(8_000)}`
    const { markdown } = htmlToMarkdown("<a href=#b>x</a> ".repeat(2_000), base)

    expect(markdown.length).toBeLessThan(MAX_ADDRESS_CHARS * 1.1)
    expect(markdown.endsWith("x x")).toBe(true)
  })

  it("leaves templates out however many there are", () => {
    expect(read(`a${"<template><p>no</p></template>".repeat(2_000)}b`)).toBe(
      "ab",
    )
  })
})

describe("an ordinary page", () => {
  it.each(pages)("$name reads as before", ({ html, expected }) => {
    expect(htmlToMarkdown(html, BASE)).toEqual(expected)
    expect(
      htmlToMarkdown(html, BASE, { drop: () => false, prune: () => {} }),
    ).toEqual(expected)
  })
})
