---
"@kaperkunde/mcp": patch
---

`/web`: long runs of white space were slow to convert, and so were some other unusual pages (formatting elements never closed, very deep nesting, very many scripts or line breaks). `htmlToMarkdown` now takes time in proportion to the page. To do so it bounds what no ordinary page holds: white space past 1,000 characters in a row is cut, what is nested very deep is kept as plain text, and a page that makes more than 250,000 nodes, or parses for too long, is read only that far. The optional peer `@mixmark-io/domino` is now 2.3 or later.
