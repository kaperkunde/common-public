# @kaperkunde/ai

## 0.3.1

### Patch Changes

- bc45802: `createFakeLlm` from `./testing` sends `connection: close` with every answer: replies, streams, errors and the model list. Each request gets a connection of its own, so a test that blocks the thread needs no retry around `fetch`. The options and the scripted behaviour stay as they are.
- Updated dependencies [711ea04]
  - @kaperkunde/mcp@0.7.0

## 0.3.0

### Minor Changes

- f7adb30: An agent engine, and what it needs from a model call. All additions: with none
  of the new options set, a call sends the same bytes as 0.2.2.

  - `@kaperkunde/ai/agents`: long-lived, append-only threads over ports, with a
    tool loop, forks, a feed, compaction and a yes-or-no validator. It needs no SDK
    or provider.
  - `@kaperkunde/ai/tools`: `toModelTools`, `toAgentTools` and `modelPort`, over
    `@kaperkunde/mcp` (a new optional peer).
  - `runModel` takes `cache`, `cacheTtl`, `singleStep` and several instruction
    blocks.
  - `withoutReasoning` and `askOneShot`.
  - `memoryStore` and `scriptedModel` from `./testing`.

### Patch Changes

- a5ae11f: `engines.node` is `>=24`: the oldest Node the packages run on, not the one they are developed with.
- Updated dependencies [a5ae11f]
- Updated dependencies [a5ae11f]
- Updated dependencies [a5ae11f]
  - @kaperkunde/mcp@0.5.0
  - @kaperkunde/next-kit@0.2.1
  - @kaperkunde/security@0.7.0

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
