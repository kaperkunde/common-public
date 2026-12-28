import { HeadMoved } from "./types"
import type { AgentMessage, AgentThread, StorePort } from "./types"

const TRIES = 5

/**
 * Runs a write that is conditioned on the thread's head. Another writer getting there first
 * (HeadMoved) wrote nothing of ours, so the write is tried again from a fresh read of the
 * thread: a row is never written twice, and nothing is rewound.
 */
export const retryHead = async <T>(
  store: StorePort,
  thread: AgentThread,
  write: (head: number) => Promise<T>,
): Promise<T> => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await write(thread.head)
    } catch (error) {
      if (!(error instanceof HeadMoved) || attempt >= TRIES) throw error
      Object.assign(thread, await store.load(thread.id))
    }
  }
}

/** Appends to the stored thread, keeping the in-hand copy in step. */
export const appendTo = async (
  store: StorePort,
  thread: AgentThread,
  messages: Omit<AgentMessage, "seq">[],
): Promise<void> => {
  if (messages.length === 0) return
  const head = await retryHead(store, thread, (expect) =>
    store.append(thread.id, expect, messages),
  )
  thread.messages = [
    ...thread.messages,
    ...messages.map((m, i) => ({ ...m, seq: head - messages.length + 1 + i })),
  ]
  thread.head = head
}

export const asList = <T>(one: T | T[]): T[] =>
  Array.isArray(one) ? one : [one]

/** The text of an answer tool's arguments (`{ text }`), or undefined when there is none. */
export const answerText = (args: unknown): string | undefined => {
  if (typeof args !== "object" || args === null) return undefined
  const text = (args as { text?: unknown }).text
  return typeof text === "string" && text.trim() ? text : undefined
}
