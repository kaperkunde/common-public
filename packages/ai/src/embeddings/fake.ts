import type { EmbeddingErrorCode, EmbeddingsProvider } from "./types"
import { normalizeVector } from "./vectors"

export type FakeEmbeddingsOptions = {
  /** Default 256. */
  dimensions?: number
  /** Answer every call with this failure instead. */
  failWith?: EmbeddingErrorCode
}

/** 32-bit FNV-1a. */
const hashOf = (text: string): number => {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/**
 * A deterministic, offline stand-in: words are hashed into signed buckets, so
 * texts sharing words land close together. It knows nothing about meaning, and
 * its scores say nothing about a real model's thresholds.
 */
// No runtime import of next-kit: `@kaperkunde/ai/testing` must load without it.
export const fakeEmbeddings = (
  options: FakeEmbeddingsOptions = {},
): EmbeddingsProvider => {
  const { dimensions = 256, failWith } = options
  const embedOne = (text: string): Float32Array => {
    const vector = new Float32Array(dimensions)
    const words =
      text
        .normalize("NFKC")
        .toLowerCase()
        .match(/[\p{L}\p{N}]+/gu) ?? []
    for (const word of words.length > 0 ? words : [text]) {
      const hash = hashOf(word)
      vector[hash % dimensions]! += hash & 0x80000000 ? -1 : 1
    }
    return normalizeVector(vector)
  }
  return {
    name: "fake",
    model: "fake",
    dimensions,
    embed: async (texts, call = {}) => {
      call.signal?.throwIfAborted()
      const usage = { tokens: 0, requests: 0 }
      if (failWith) {
        return { ok: false, code: failWith, message: "Fake failure.", usage }
      }
      if (texts.some((text) => !text.trim())) {
        return {
          ok: false,
          code: "INVALID",
          message: "Empty text has no embedding.",
          usage,
        }
      }
      return { ok: true, embeddings: texts.map(embedOne), usage }
    },
  }
}
