// The package's own types declare the unscoped name "domino"; this is the
// part of it used here.
declare module "@mixmark-io/domino" {
  const domino: {
    createDocument(html?: string, force?: boolean): Document
    createIncrementalHTMLParser(): {
      end(html?: string): void
      process(shouldPause: () => boolean): boolean
      document(): Document
    }
  }
  export default domino
}

// Internal, and so loosely typed: the parser's stack of open elements.
declare module "@mixmark-io/domino/lib/HTMLParser.js" {
  type ElementStack = { elements: Node[]; push(element: Node): void }
  const HTMLParser: { ElementStack: { prototype: ElementStack } }
  export default HTMLParser
}
