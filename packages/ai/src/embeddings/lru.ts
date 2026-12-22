/** A small least-recently-used map; a limit of 0 keeps nothing. */
export const createLru = <V>(limit: number) => {
  const entries = new Map<string, V>()
  return {
    get: (key: string): V | undefined => {
      const value = entries.get(key)
      if (value !== undefined) {
        entries.delete(key)
        entries.set(key, value)
      }
      return value
    },
    set: (key: string, value: V): void => {
      if (limit <= 0) return
      entries.delete(key)
      entries.set(key, value)
      // Maps iterate in insertion order: the first key is the oldest.
      for (const oldest of entries.keys()) {
        if (entries.size <= limit) break
        entries.delete(oldest)
      }
    },
  }
}
