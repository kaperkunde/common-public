---
"@kaperkunde/ai": minor
---

Add `@kaperkunde/ai/embeddings` (server only): an `EmbeddingsProvider` interface, `openAICompatibleEmbeddings` (batching, rate gate, retries on 429, 5xx and network failures, optional LRU cache, unit-length vectors, `Result` for expected failures), `normalizeVector` and a deterministic `fakeEmbeddings` (also in `./testing`). The new entry needs the optional peer `@kaperkunde/next-kit`.
