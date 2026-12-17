---
"@kaperkunde/tokens": minor
---

The stub serves `GET /api/v1/voices/:id/sample` (an mp3, `not_found` for a voice it does not have), as the Token Center now does for "play a sample" buttons. `ProviderId` gains `"orq"` (Orq.ai, the center's fourth provider), so `Balance.byProvider` carries an `orq` key; a `switch` over `ProviderId` should allow it.
