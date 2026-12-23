---
"@kaperkunde/ai": patch
---

Meter more of a failed attempt. `onUsage` now also reports a request the provider had answered when the call died while its tools were still running, and, for a streamed Anthropic call, the request that was still being answered: its whole input (cache reads and writes included) and the output counted as the answer began. Other providers, and calls without `onStream`, report nothing for a request that never finished, so that one is still missing from `requests`.
