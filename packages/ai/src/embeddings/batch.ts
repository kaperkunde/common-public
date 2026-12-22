/** A deliberately high guess: models count about 4 characters a token. */
export const estimateTokens = (text: string): number =>
  Math.ceil(text.length / 3) + 1

/**
 * Consecutive runs of texts within both per-request limits. A text over the
 * token limit on its own goes alone: the provider decides about it.
 */
export const batchTexts = (
  texts: readonly string[],
  maxItems: number,
  maxTokens: number,
): string[][] => {
  const batches: string[][] = []
  let current: string[] = []
  let tokens = 0
  for (const text of texts) {
    const cost = estimateTokens(text)
    if (
      current.length > 0 &&
      (current.length >= maxItems || tokens + cost > maxTokens)
    ) {
      batches.push(current)
      current = []
      tokens = 0
    }
    current.push(text)
    tokens += cost
  }
  if (current.length > 0) batches.push(current)
  return batches
}
