# @kaperkunde/ai

## 0.2.2

### Patch Changes

- 18c1532: Drop two initial values that were always overwritten, in the fake LLM server and in `createServerWatch`, as ESLint 10 asks. No change in behaviour.

## 0.2.1

### Patch Changes

- 0463d3e: Meter more of a failed attempt. `onUsage` now also reports a request the provider had answered when the call died while its tools were still running, and, for a streamed Anthropic call, the request that was still being answered: its whole input (cache reads and writes included) and the output counted as the answer began. Other providers, and calls without `onStream`, do not say what a request that never finished used, so that one is still missing from `requests`, or an entry of zeros. An Anthropic stream closed early without an error, which passes for an answer, now reports its request the same way instead of as zeros.

## 0.2.0

### Minor Changes

- adc0b51: Add `@kaperkunde/ai/embeddings` (server only): an `EmbeddingsProvider` interface, `openAICompatibleEmbeddings` (batching, rate gate, retries on 429, 5xx and network failures, optional LRU cache, unit-length vectors, `Result` for expected failures), `normalizeVector` and a deterministic `fakeEmbeddings` (also in `./testing`). The new entry needs the optional peer `@kaperkunde/next-kit`.

## 0.1.0

### Minor Changes

- 97a558f: New package: provider and config, `createRunModel` (admission, usage and trace hooks, fallback model, prompt-cache marks, streaming), generic model roles, backend choice and guarded own-key endpoints, speech adapters (OpenAI, ElevenLabs, fake) and a scripted fake LLM server for tests.

### Patch Changes

- 97a558f: Meter a failed attempt: `onUsage` now reports every request the provider finished before a call threw (a provider error, timeout, abort or a stream cut off mid-tool-loop), with `failed: true` and `failureKind`, instead of `requests: []`. A streamed call that times out or is aborted now throws instead of returning a partial answer, and an abort or timeout error no longer breaks the failure report when its message is read-only.
