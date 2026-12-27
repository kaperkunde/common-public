// The package's own types declare the unscoped name "domino"; this is the
// part of it used here.
declare module "@mixmark-io/domino" {
  const domino: {
    createDocument(html?: string, force?: boolean): Document
  }
  export default domino
}
