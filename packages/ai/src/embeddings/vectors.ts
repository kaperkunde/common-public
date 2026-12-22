/** A unit-length copy (a zero vector stays zero). */
export const normalizeVector = (vector: ArrayLike<number>): Float32Array => {
  const out = Float32Array.from(vector)
  let sum = 0
  for (const value of out) sum += value * value
  if (sum === 0) return out
  const length = Math.sqrt(sum)
  return out.map((value) => value / length)
}
