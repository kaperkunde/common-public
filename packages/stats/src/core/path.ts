import { MAX_PATH } from "./types"

/**
 * A page's path with no query string, no fragment and no trailing slash
 * (except the root). Takes a path or a full address. Returns "" for what is
 * no path at all.
 */
export function cleanPath(input: string): string {
  let value = (input ?? "").trim()
  if (!value) return ""
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    try {
      value = new URL(value).pathname
    } catch {
      return ""
    }
  }
  if (value.startsWith("//")) value = "/" + value.replace(/^\/+/, "")
  const cut = value.search(/[?#]/)
  if (cut >= 0) value = value.slice(0, cut)
  if (!value.startsWith("/")) value = "/" + value
  value = value.replace(/\/{2,}/g, "/")
  // Control characters have no place in a stored path.
  // eslint-disable-next-line no-control-regex
  value = value.replace(/[\u0000-\u001f\u007f]/g, "")
  if (value.length > 1 && value.endsWith("/")) value = value.slice(0, -1)
  return value.slice(0, MAX_PATH)
}

/**
 * Whether a path matches a pattern: exact (`/features`), or a prefix
 * (`/blog/*` matches `/blog/a` and `/blog`).
 */
export function matchPage(pattern: string, path: string): boolean {
  const p = cleanPath(path)
  if (pattern.endsWith("/*")) {
    const base = cleanPath(pattern.slice(0, -2)) || ""
    return p === base || p.startsWith(base + "/")
  }
  if (pattern === "*") return true
  return p === cleanPath(pattern)
}

export function matchesAny(patterns: readonly string[], path: string): boolean {
  return patterns.some((pattern) => matchPage(pattern, path))
}
