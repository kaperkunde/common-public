---
"@kaperkunde/config": minor
---

Add `kk-service-release` and `@kaperkunde/config/service-release`: a release step for PCP services. It publishes the service definition pinned to the image just pushed, beside that image and for the same platforms, reads it back without a sign-in, runs an optional check, and only then moves `latest` and `pcp-service`.
