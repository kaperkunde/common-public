---
"@kaperkunde/pcpgg-protocol": patch
---

The types now say that a tunnel frame is a `Uint8Array` over a plain `ArrayBuffer` (`encodeFrame`'s result and what `Transport.send` receives), which TypeScript 7 needs to pass it to a `WebSocket`. Nothing changes at run time, and apps change nothing.
