---
"@kaperkunde/config": patch
---

`kk-service-release` no longer fails when the registry is slow to show an image it has just accepted: a lookup that answers "not found" is repeated for up to 30 seconds. Any other error still stops the release at once, and the message now says what the registry answered.
