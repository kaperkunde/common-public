---
"@kaperkunde/mcp": minor
---

`/web`: `htmlToMarkdown` has a new `drop` option, asked once of each element, to leave out what a page does not show, in time that grows with the page. `drop` and `prune` now see the page as parsed, before its bounds flatten anything: in 0.5.1, text that a page hid very deep could reach the answer. A page that holds more than 500 elements open is now read only up to there, and templates are no longer read as ordinary elements past 500 of them.
