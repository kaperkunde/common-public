# @kaperkunde/ai

Model calls for Kaperkunde's apps, written once. A provider and config you hand
values to, `runModel` with admission and usage hooks, fallback models, prompt
cache marks, a tracing sink, generic model roles, backend choice (the
deployment's model or a person's own), speech synthesis adapters, embeddings, and
an agent engine over ports,
and scripted fakes for tests. It holds no ledger, billing, pause or job code: the app owns
what is decided (admission, the books), the package owns the mechanics. Nothing
in it names an app, a table, a role or an env var.

Peer dependencies: `ai` ^7, `@ai-sdk/anthropic` ^4, `@ai-sdk/openai-compatible`
^3, `@kaperkunde/security` (for guarded fetches to a person's own endpoint),
`@kaperkunde/next-kit` (for `Result`; only `./embeddings` needs it),
`@kaperkunde/mcp` (only `./tools` needs it). `./agents` needs none of them.

## `@kaperkunde/ai`

| Export                                                                                                                                                                                    | What it gives                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `defineLlmConfig({ baseURL, apiKey, provider, models, toolChoice })`                                                                                                                      | The deployment's model config from values the app read itself. Never throws; `enabled: false` when half-set. Also `parseModels`, `llmProviderOf`, `llmConfigProblem`, `modelFor`, `LlmOffError`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `createRunModel<C>(hooks)`                                                                                                                                                                | Returns `runModel(run)`: resolves the back end, builds the provider, marks the prompt cache, runs `generateText` (or `streamText` with `onStream`, same answer shape), asks `fallbackModel` once on the provider's trouble, and calls your hooks. `C` is your own context type (user id, purpose...), passed through untouched.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| hook `backend`                                                                                                                                                                            | Which back end serves (`ResolvedBackend`): one fixed value, or a function that may throw a `BackendRefusedError` before anything is owed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| hook `beforeCall(ctx)`                                                                                                                                                                    | Admission, after the back end is chosen: `{ context, model, attempt, backend }`. Throw to refuse; a refused call reaches no `onUsage`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| hook `onUsage(row)`                                                                                                                                                                       | Called in a `finally` for every attempt: `{ kind: "llm", userId, purpose, scopeId, jobId, activity, context, model, source, attempt, usage, requests, call, startedAt, ms, failure?, failed?, failureKind? }`. `requests` is one entry per request (`inputTokens, outputTokens, cachedTokens, cacheWriteTokens, cacheWrite1hTokens, reasoningTokens, inferenceGeo, speed, serviceTier, dimensions?`) as the provider billed it; `call` adds call-level totals. A failed attempt (a provider error, a timeout, an abort, a stream cut off) still reports every request the provider answered before it died, also when that request's tools were still running, and, for a streamed Anthropic call, the request being answered (its whole input; `outputTokens` only as counted when the answer began, so a floor). Other providers say nothing of a request they did not finish, and neither does a call without `onStream`: that one is missing from `requests`, or an entry of zeros. An Anthropic stream closed early without an error passes for an answer (`finishReason: "interrupted"`), so its row is not `failed`, but its request is reported the same way. Each row comes with `failed: true` and `failureKind` (`timeout`, `abort` or `error`), so those tokens are metered; the fallback is its own row. A failure before the first request reports `requests: []`. What it returns (a row id) becomes the trace's `usageRef`. Never fails the call. |
| hook `trace(call, { context, usageRef })`                                                                                                                                                 | Injected trace sink: a clipped `TraceCall` (instructions, messages, each step's tool calls and results, usage, error).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `chatModel`, `markCachePrefix`, `fallbackWorthy`, `requestsOf`                                                                                                                            | The pieces on their own. Anthropic gets cache marks on the instructions, the first message, shared instructions and (for tool loops) the conversation end; other providers get the same ordering unmarked.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `modelRoles({ writer: [], checker: ["haiku", "sonnet"] })`                                                                                                                                | Roles are yours. `modelForRole(role, { ownerModel, settings, offered })` picks the admin's row, else the first offered model of a family, else the owner's; with a fallback. `offeredModels`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `backendSequence`, `orderFor`, `chooseBackend`, `finalRefusal`, `ownVerdict`, `deploymentOffers`, `modelForPlayer`, `pickedModel`, `pickableModels`, `aiAvailability`, `ownEndpointShape` | Pure rules for "the deployment's model or the person's own, in their order, falling to the other". Sources are `deployment` and `own`; orders `own_then_deployment`, `deployment_then_own`, `own_only`, `deployment_only`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `createOwnBackend({ baseUrl, sealedKey, openKey, allowPrivate })`, `guardedFetch`, `resolveByOrder`                                                                                       | A person's own endpoint as a `ResolvedBackend`: the address checked, the key opened by _your_ `openKey` (sealing stays with you; see `@kaperkunde/security` `createSecretBox`), every request through `publicFetch` so a name cannot be pointed at your network.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

```ts
import {
  createRunModel,
  BackendRefusedError,
  defineLlmConfig,
} from "@kaperkunde/ai"

const config = defineLlmConfig({
  baseURL: process.env.MY_LLM_URL,
  apiKey: process.env.MY_LLM_KEY,
  models: process.env.MY_LLM_MODELS,
})

export const runModel = createRunModel<{ userId: string; purpose: string }>({
  backend: ({ context }) => resolveFor(context.userId), // your order, your key box
  beforeCall: async ({ context, backend }) => {
    if (backend.source === "deployment" && !(await hasCredit(context.userId))) {
      throw new BackendRefusedError("Out of credit.", { reason: "out" })
    }
  },
  onUsage: async (row) => {
    if (row.kind === "llm") return (await recordUsage(row)).id // becomes trace usageRef
  },
  trace: (call, { context }) => saveTrace(context.userId, call),
})

const result = await runModel({
  context: { userId, purpose: "chat" },
  model: config.defaultModel,
  fallbackModel: "smaller-model",
  instructions: "Be brief.",
  messages: [{ role: "user", content: "Hi" }],
  tools: {},
})
```

### The cache, one step, one answer

`runModel` also takes:

- `instructions` as several blocks. They stay apart only under a `cache` plan on
  Anthropic; otherwise they are joined by a blank line.
- `cache`: `{ system: number[], messages: number[], end: boolean }` says exactly
  where Anthropic's marks go (indexes into the blocks, `sharedInstructions`
  being block 0 where set, and into `messages`; `end` is the automatic mark), at
  most `MAX_CACHE_MARKS`. `"none"` sets none.
- `cacheTtl`: `"5m"` (the default) or `"1h"`.
- `singleStep`: the tools carry no `execute`, the calls are answered and not
  run, and the tool choice is `auto`.

With none of them set, a call sends the same bytes as before they existed.

`withoutReasoning(messages, { emptied })` gives a conversation without the
model's reasoning, to be sent again; an assistant message left empty is dropped
(`"drop"`, the default) or kept with an empty text part (`"keep"`).

`askOneShot(runModel, { run, tool: { name, description, inputSchema }, read })`
asks for one tool call and parses it with `read`, which returns
`{ ok: true, value }` or `{ ok: false, problem }`. A refusal goes back to the
model once, a reply in words is nudged once, and the answer is
`{ ok: true, value }` or `{ ok: false, reason: "silent" | "refused", message }`.

## `@kaperkunde/ai/agents`

An agent engine that imports no SDK, database or app. A thread is long-lived and
only ever appended to: there is no cut, rewind, reset or rebuild. You hand in
the ports (`ModelPort`, `StorePort`, optionally a `FeedPort`) and an
`AgentConfig`; see the types. It ships no SQL: the tables are yours.

| Export                                          | What it does                                                                                   |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `runAgent`                                      | Claims the thread, compacts if over the mark, appends the input, loops until a tool in `ends`. |
| `forkAgent`                                     | Asks something on the thread's exact prefix (so it reads the cache) without writing to it.     |
| `feedThread`                                    | Appends your data a chunk at a time, summarising chunks as configured.                         |
| `compact`, `needsCompaction`                    | A new epoch with fresh layers, the opening and a summary. Old rows stay.                       |
| `askYesNo`, `ValidatorSilent`                   | One yes-or-no question to a model, asked twice at most.                                        |
| `buildRequest`, `threadBreakpoints`             | The request's layout: tools sorted by name, layers, messages, and at most four cache marks.    |
| `runLoop`, `runTool`, `appendTo`, `refusal` ... | The parts, for a host that keeps its own loop over a thread.                                   |

## `@kaperkunde/ai/tools`

The bridges to `@kaperkunde/mcp` tools (`defineTool`).

| Export                                                                       | What it gives                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `toModelTools(tools, { app, signal?, onCall?, onAnswer?, maxAnswerChars? })` | A catalogue as the AI SDK's `ToolSet`, run by the SDK. A refusal answers `{ ok: false, error, code }`.                                                                                                                 |
| `toAgentTools(tools, { app: (ctx) => App, write })`                          | A catalogue as the engine's tools; names in `write` are of kind `write`.                                                                                                                                               |
| `modelPort({ runModel, run: (req) => ({ context, ... }), maxAnswerChars? })` | The engine's `ModelPort` over `runModel`: one step a call, the engine's cache marks, no reasoning stored, tool answers cut at `MAX_TOOL_ANSWER` (12,000). `run` adds the context, model, fallback, activity and so on. |
| `cachePlanOf(request)`                                                       | A request's breakpoints as a `cache` plan.                                                                                                                                                                             |

## `@kaperkunde/ai/speech`

`Speech` is `synthesize({ text, voice, format }) -> { audio: Uint8Array, mime, chars, seconds? }`.
Adapters are plain `fetch`; endpoint, key, model and voice are yours.

| Export                                                             | What it gives                                                                   |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `openaiSpeech({ apiKey, model, baseURL?, instructions?, speed? })` | OpenAI `/audio/speech` or any server that speaks it. mp3, wav, opus, aac, flac. |
| `elevenlabsSpeech({ apiKey, model?, voiceSettings?, baseURL? })`   | ElevenLabs text-to-speech; `voice` is the voice id. mp3 only.                   |
| `fakeSpeech({ failWith?, charsPerSecond? })`                       | A tiny valid silent mp3 or wav; no network.                                     |

Every adapter takes `onUsage` (and `context`), called in a `finally` with
`{ kind: "tts_chars", units (= chars), userId, purpose, scopeId, jobId, activity, source, adapter, model, voice, seconds?, startedAt, ms, failure? }` (pass the accounting fields on `synthesize`; adapters also take `beforeCall`):
the same shape family as `runModel`'s `onUsage` (`UsageRow` is the union).

## `@kaperkunde/ai/embeddings`

Server only. `EmbeddingsProvider` is
`embed(texts, { inputType?, signal?, deadline? })`, answering a `Result`:
`{ ok: true, embeddings: Float32Array[], usage: { tokens, requests } }` (unit
length, in input order) or `{ ok: false, code, message, status?, retryAfterMs?, usage }`
with `code` one of `INVALID`, `UNAUTHORIZED`, `RATE_LIMITED`, `UNAVAILABLE`.
A network failure or timeout that outlasts the retries, and an abort, throw.

| Export                                                | What it gives                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `openAICompatibleEmbeddings({ baseUrl, model, ... })` | `POST {baseUrl}/embeddings` in OpenAI's shape. Options: `apiKey`, `dimensions`, `headers`, `fetch`, `sendInputType` (adds `input_type`), `maxBatchItems` (1000), `maxBatchTokens` (8000, estimated), `requestsPerMinute`, `maxRetries` (2, on 429, 5xx and network failures), `timeoutMs`, `maxWaitMs`, `cacheSize` (an in-memory LRU; off by default). |
| `fakeEmbeddings({ dimensions?, failWith? })`          | Deterministic and offline: texts sharing words score close. Also exported from `./testing`.                                                                                                                                                                                                                                                             |
| `normalizeVector(vector)`                             | A unit-length `Float32Array` copy.                                                                                                                                                                                                                                                                                                                      |

The rate gate and cache belong to the provider you made, so make one and keep
it. For an endpoint a person typed in, pass `fetch: guardedFetch(false)`.

```ts
import { openAICompatibleEmbeddings } from "@kaperkunde/ai/embeddings"

export const embeddings = openAICompatibleEmbeddings({
  baseUrl: process.env.MY_EMBEDDINGS_URL!,
  apiKey: process.env.MY_EMBEDDINGS_KEY,
  model: process.env.MY_EMBEDDINGS_MODEL!,
})

const result = await embeddings.embed(["first text", "second text"])
if (result.ok) await save(embeddings.model, result.embeddings)
```

## `@kaperkunde/ai/testing`

`createFakeLlm({ script, replies, usage, failFirst, failAfter, models })` starts a real
HTTP server speaking OpenAI-compatible chat completions (streaming and tool
calls included) on a free port. `script(request)` decides each answer from the
conversation (`request.lastUserText`, `.tools`, `.answeringATool`,
`.lastToolText`, `.called(name)`, `.takes(tool, arg)`); `replies` are handed out
in order; every reply reports the same usage. `fake.baseURL` is the base URL,
`fake.seen()` what it was sent, `fake.close()` stops it. Every answer closes its
connection, so a test that blocks the thread needs no retry. `fakeSpeech` and
`fakeEmbeddings` are re-exported, and for the engine `memoryStore(init)` (an
in-memory `StorePort`) and `scriptedModel(replies)` (a `ModelPort` answering from
a script), with the small builders for both: `callOf`, `reply`, `usage`,
`textTool`, `testConfig`, `userMsg`, `opening` and `serialise`.

```ts
const llm = await createFakeLlm({
  script: (r) =>
    r.lastUserText.includes("hi") ? { text: "Hello." } : undefined,
})
const runModel = createRunModel({
  backend: { source: "deployment", baseURL: llm.baseURL, toolChoice: "auto" },
})
```
