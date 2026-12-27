import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import {
  hasToolCall,
  jsonSchema,
  stepCountIs,
  tool,
  type ModelMessage,
  type ToolSet,
} from "ai"
import { describe, expect, it } from "vitest"

import type { LlmProvider, ToolChoiceMode } from "./config"
import { createRunModel, type ModelRun } from "./run"

/**
 * The bytes a call sends when none of the later options (a cache plan or time,
 * `singleStep`, several instruction blocks) is set must be the ones 0.2.2 sent:
 * a changed byte costs every running app a prompt-cache write. The fixture was
 * recorded by running this file on the 0.2.2 sources with RECORD_REQUESTS=1.
 *
 * A new version of the AI SDK or a provider may change these bytes by itself.
 * Read the difference before recording again.
 */
const FIXTURE = join(import.meta.dirname, "__fixtures__", "requests-0.2.2.json")

type Sent = {
  url: string
  method: string
  headers: Record<string, string>
  body: string
}

type Said = { text?: string; call?: { name: string; input: unknown } }

const anthropicReply = (said: Said, n: number) => ({
  type: "message",
  id: `msg_${n}`,
  role: "assistant",
  model: "a-model",
  content: said.call
    ? [
        {
          type: "tool_use",
          id: `toolu_${n}`,
          name: said.call.name,
          input: said.call.input,
        },
      ]
    : [{ type: "text", text: said.text ?? "Done." }],
  stop_reason: said.call ? "tool_use" : "end_turn",
  usage: { input_tokens: 10, output_tokens: 5 },
})

const openAiReply = (said: Said, n: number) => ({
  id: `chat_${n}`,
  object: "chat.completion",
  created: 0,
  model: "a-model",
  choices: [
    {
      index: 0,
      message: {
        role: "assistant",
        content: said.call ? null : (said.text ?? "Done."),
        ...(said.call
          ? {
              tool_calls: [
                {
                  id: `call_${n}`,
                  type: "function",
                  function: {
                    name: said.call.name,
                    arguments: JSON.stringify(said.call.input),
                  },
                },
              ],
            }
          : {}),
      },
      finish_reason: said.call ? "tool_calls" : "stop",
    },
  ],
  usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
})

const openAiStream = (n: number) =>
  [
    {
      id: `chat_${n}`,
      object: "chat.completion.chunk",
      created: 0,
      model: "a-model",
      choices: [{ index: 0, delta: { role: "assistant", content: "Hi." } }],
    },
    {
      id: `chat_${n}`,
      object: "chat.completion.chunk",
      created: 0,
      model: "a-model",
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    },
  ]
    .map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`)
    .join("") + "data: [DONE]\n\n"

const anthropicStream = (n: number) =>
  [
    {
      type: "message_start",
      message: {
        ...anthropicReply({}, n),
        content: [],
        stop_reason: null,
      },
    },
    {
      type: "content_block_start",
      index: 0,
      content_block: { type: "text", text: "" },
    },
    {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: "Hi." },
    },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: "end_turn" },
      usage: { output_tokens: 5 },
    },
    { type: "message_stop" },
  ]
    .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    .join("")

const record = async (
  provider: LlmProvider,
  toolChoice: ToolChoiceMode,
  run: ModelRun<ToolSet, null>,
  replies: Said[],
  // Providers are kept by where they point, not by their fetch: each record
  // needs its own. The source is part of that key and is never sent.
  source: string,
): Promise<Sent[]> => {
  const sent: Sent[] = []
  const fake: typeof fetch = async (input, init) => {
    const n = sent.length + 1
    const headers = Object.fromEntries(
      [...new Headers(init?.headers)].filter(([name]) => name !== "user-agent"),
    )
    const body = String(init?.body)
    sent.push({
      url: String(input),
      method: init?.method ?? "GET",
      headers,
      body,
    })
    const said = replies[n - 1] ?? {}
    if ((JSON.parse(body) as { stream?: boolean }).stream) {
      return new Response(
        provider === "anthropic" ? anthropicStream(n) : openAiStream(n),
        { headers: { "content-type": "text/event-stream" } },
      )
    }
    return Response.json(
      provider === "anthropic" ? anthropicReply(said, n) : openAiReply(said, n),
    )
  }
  const runModel = createRunModel<null>({
    backend: {
      source,
      baseURL: "https://model.invalid/v1",
      apiKey: "test-key",
      provider,
      toolChoice,
      fetch: fake,
    },
  })
  await runModel(run)
  return sent
}

const schema = (properties: Record<string, { type: "string" | "boolean" }>) =>
  jsonSchema({
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  })

const looping: ToolSet = {
  look: tool({
    description: "Looks at the party.",
    inputSchema: schema({ what: { type: "string" } }),
    execute: async () => ({ ok: true, seen: ["a", "b"] }),
  }),
  done: tool({
    description: "Ends the turn.",
    inputSchema: schema({ note: { type: "string" } }),
    execute: async () => ({ ok: true }),
  }),
}

const history: ModelMessage[] = [
  { role: "user", content: "THE STORY SO FAR\nNothing yet." },
  {
    role: "assistant",
    content: [
      { type: "text", text: "I will look." },
      {
        type: "tool-call",
        toolCallId: "call-old",
        toolName: "look",
        input: { what: "queue" },
      },
    ],
  },
  {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: "call-old",
        toolName: "look",
        output: { type: "json", value: { ok: true } },
      },
    ],
  },
  { role: "user", content: "What happened since." },
]

const base = { context: null, model: "a-model" }

const verdict = (description: string, strict?: true): ToolSet => ({
  verdict: tool({
    description,
    ...(strict ? { strict } : {}),
    inputSchema: schema({ ok: { type: "boolean" } }),
  }),
})

/** Calls shaped like the ones the package's callers make. */
const SHAPES: {
  name: string
  toolChoice?: ToolChoiceMode
  run: () => ModelRun<ToolSet, null>
  replies?: Said[]
}[] = [
  {
    name: "a tool loop over a kept thread",
    run: () => ({
      ...base,
      purpose: "host",
      sharedInstructions: "General notes for every thread.",
      instructions: "The charter of this one.",
      messages: history,
      tools: looping,
      toolChoice: "auto",
      stopWhen: [stepCountIs(4), hasToolCall("done")],
      cacheConversation: true,
    }),
    replies: [
      { call: { name: "look", input: { what: "now" } } },
      { call: { name: "done", input: { note: "ok" } } },
    ],
  },
  {
    name: "a summary with no tools",
    run: () => ({
      ...base,
      sharedInstructions: "General notes for every thread.",
      instructions: "The charter of this one.",
      messages: [...history, { role: "user", content: "Sum it up." }],
      tools: {},
      toolChoice: "auto",
      stopWhen: stepCountIs(1),
      maxOutputTokens: 4000,
      cacheConversation: true,
    }),
  },
  {
    name: "a checker with a verdict tool",
    run: () => ({
      ...base,
      instructions: "Check the line.",
      messages: [{ role: "user", content: "A line." }],
      tools: verdict("Gives the verdict."),
      toolChoice: "auto",
      stopWhen: [hasToolCall("verdict"), stepCountIs(1)],
      maxOutputTokens: 300,
    }),
    replies: [{ call: { name: "verdict", input: { ok: true } } }],
  },
  {
    name: "a gate with no tools",
    run: () => ({
      ...base,
      instructions: "Yes or no.",
      messages: [{ role: "user", content: "Is it?" }],
      tools: {},
      maxOutputTokens: 16,
    }),
  },
  {
    name: "a writer whose lookups are not cached",
    run: () => ({
      ...base,
      sharedInstructions: "How a line is written.",
      instructions: "This party.",
      messages: [{ role: "user", content: "Write it." }],
      tools: looping,
      toolChoice: "auto",
      stopWhen: [hasToolCall("done"), stepCountIs(2)],
      cacheConversation: false,
      providerOptions: { anthropic: { disableParallelToolUse: true } },
    }),
  },
  {
    name: "a review with one tool",
    run: () => ({
      ...base,
      purpose: "review",
      instructions: "You review an issue.",
      messages: [{ role: "user", content: "The issue." }],
      tools: verdict("Gives your verdict on the issue."),
      toolChoice: "auto",
      maxOutputTokens: 8000,
    }),
    replies: [{ call: { name: "verdict", input: { ok: false } } }],
  },
  {
    name: "a strict tool asked again",
    run: () => ({
      ...base,
      purpose: "opinion",
      instructions: "You give an opinion.",
      messages: [
        { role: "user", content: "The change." },
        { role: "user", content: "Your last answer could not be used." },
      ],
      tools: verdict("Gives your opinion.", true),
      toolChoice: "auto",
    }),
  },
  {
    name: "the back end's required tool choice",
    toolChoice: "required",
    run: () => ({
      ...base,
      instructions: ({ toolChoice }) => `Tool choice: ${toolChoice}.`,
      messages: [{ role: "user", content: "Go." }],
      tools: verdict("Gives the verdict."),
    }),
    replies: [{ call: { name: "verdict", input: { ok: true } } }],
  },
  {
    name: "a streamed call",
    run: () => ({
      ...base,
      instructions: "Talk.",
      messages: [{ role: "user", content: "Hello." }],
      tools: looping,
      cacheConversation: true,
      onStream: () => {},
    }),
  },
]

const all = async () => {
  const out: Record<string, Sent[]> = {}
  for (const provider of ["anthropic", "openai-compatible"] as const) {
    for (const shape of SHAPES) {
      out[`${provider}: ${shape.name}`] = await record(
        provider,
        shape.toolChoice ?? "auto",
        shape.run(),
        shape.replies ?? [],
        `${provider} ${shape.name}`,
      )
    }
  }
  return out
}

describe("request bytes", () => {
  it("sends what 0.2.2 sent", async () => {
    const sent = await all()
    if (process.env.RECORD_REQUESTS) {
      writeFileSync(FIXTURE, `${JSON.stringify(sent, null, 2)}\n`)
    }
    const recorded = JSON.parse(readFileSync(FIXTURE, "utf8")) as typeof sent
    expect(Object.keys(sent)).toEqual(Object.keys(recorded))
    for (const [name, requests] of Object.entries(sent)) {
      expect(requests, name).toStrictEqual(recorded[name])
    }
  })
})
