# @kaperkunde/ai

## 0.2.0

### Minor Changes

- adc0b51: Add `@kaperkunde/ai/embeddings` (server only): an `EmbeddingsProvider` interface, `openAICompatibleEmbeddings` (batching, rate gate, retries on 429, 5xx and network failures, optional LRU cache, unit-length vectors, `Result` for expected failures), `normalizeVector` and a deterministic `fakeEmbeddings` (also in `./testing`). The new entry needs the optional peer `@kaperkunde/next-kit`.

## 0.1.0

### Minor Changes

- 97a558f: New package: provider and config, `createRunModel` (admission, usage and trace hooks, fallback model, prompt-cache marks, streaming), generic model roles, backend choice and guarded own-key endpoints, speech adapters (OpenAI, ElevenLabs, fake) and a scripted fake LLM server for tests.

### Patch Changes

- 97a558f: Meter a failed attempt: `onUsage` now reports every request the provider finished before a call threw (a provider error, timeout, abort or a stream cut off mid-tool-loop), with `failed: true` and `failureKind`, instead of `requests: []`. A streamed call that times out or is aborted now throws instead of returning a partial answer, and an abort or timeout error no longer breaks the failure report when its message is read-only.
