// The package's own types declare the unscoped name "domino"; this is the
// part of it used here.
declare module "@mixmark-io/domino" {
  const domino: {
    createIncrementalHTMLParser(): {
      end(html?: string): void
      process(shouldPause: () => boolean): boolean
      document(): Document
    }
  }
  export default domino
}
