import { describe, expect, it } from "vitest"

import { htmlToMarkdown } from "./html"
import { CROWDED_DEPTH, MAX_ADDRESS_CHARS, MAX_SPACE_RUN } from "./html-bounds"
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

function timed(html: string): number {
  const start = performance.now()
  read(html)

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
})

describe("the bounds", () => {
  it("cuts a run of white space and keeps what is around it", () => {
    expect(read(`<p>a${"\u00a0".repeat(MAX_SPACE_RUN * 3)}b`)).toBe(
      `a${"\u00a0".repeat(MAX_SPACE_RUN)}b`,
    )
  })

  it("keeps the words of what is nested too deep", () => {
    expect(read(`${"<div>".repeat(300)}<p>one</p><p>two</p>`)).toBe("one two")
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
  })
})
