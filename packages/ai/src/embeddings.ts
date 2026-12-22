export {
  openAICompatibleEmbeddings,
  type OpenAICompatibleEmbeddingsOptions,
} from "./embeddings/openai-compatible"
export { fakeEmbeddings, type FakeEmbeddingsOptions } from "./embeddings/fake"
export { normalizeVector } from "./embeddings/vectors"
export type {
  EmbedOptions,
  EmbedResult,
  EmbeddingErrorCode,
  EmbeddingInputType,
  EmbeddingUsage,
  EmbeddingsProvider,
} from "./embeddings/types"
