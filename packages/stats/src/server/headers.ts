import { COUNTRY_PATTERN } from "../core/types"

/** Header bags the tracker reads: a fetch `Headers`, or Node's `req.headers`. */
export type HeaderBag =
  | Headers
  | Record<string, string | string[] | undefined>
  | { get(name: string): string | null }

export function readHeader(headers: HeaderBag, name: string): string {
  const lower = name.toLowerCase()
  if (typeof (headers as Headers).get === "function") {
    return (headers as Headers).get(lower) ?? ""
  }
  const bag = headers as Record<string, string | string[] | undefined>
  for (const [key, value] of Object.entries(bag)) {
    if (key.toLowerCase() !== lower) continue
    return Array.isArray(value) ? (value[0] ?? "") : (value ?? "")
  }
  return ""
}

/** The client address as the nearest proxy saw it: the last hop of `X-Forwarded-For` is the one our own proxy wrote. */
export function defaultClientIp(headers: HeaderBag): string {
  const direct = readHeader(headers, "cf-connecting-ip").trim()
  if (direct) return direct
  const forwarded = readHeader(headers, "x-forwarded-for")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
  const last = forwarded[forwarded.length - 1]
  if (last) return last
  return readHeader(headers, "x-real-ip").trim()
}

/**
 * A country code as the center keeps it (two letters, upper case), or "" for
 * anything else: nothing, junk, and the CDNs' "XX" (unknown) and "T1" (Tor).
 */
export function countryCode(value: unknown): string {
  const code = typeof value === "string" ? value.trim().toUpperCase() : ""
  return COUNTRY_PATTERN.test(code) && code !== "XX" && code !== "T1"
    ? code
    : ""
}

export function defaultCountry(headers: HeaderBag): string {
  for (const name of [
    "cf-ipcountry",
    "x-vercel-ip-country",
    "cloudfront-viewer-country",
  ]) {
    const value = countryCode(readHeader(headers, name))
    if (value) return value
  }
  return ""
}

/** Do Not Track or Global Privacy Control: record nothing. */
export function optedOut(headers: HeaderBag): boolean {
  return (
    readHeader(headers, "dnt").trim() === "1" ||
    readHeader(headers, "sec-gpc").trim() === "1"
  )
}

/** A browser fetching a page in advance: nobody is looking at it yet. */
export function isPrefetch(headers: HeaderBag): boolean {
  const purpose = `${readHeader(headers, "purpose")} ${readHeader(headers, "sec-purpose")}`
  return (
    /prefetch|prerender/i.test(purpose) ||
    Boolean(readHeader(headers, "next-router-prefetch")) ||
    Boolean(readHeader(headers, "x-middleware-prefetch")) ||
    readHeader(headers, "x-moz").toLowerCase() === "prefetch"
  )
}

export function hostOf(headers: HeaderBag): string {
  const forwarded = readHeader(headers, "x-forwarded-host")
    .split(",")[0]
    ?.trim()
  const raw = forwarded || readHeader(headers, "host")
  return raw.toLowerCase().replace(/:\d+$/, "")
}

export function toHeaders(headers: HeaderBag): Headers {
  if (headers instanceof Headers) return headers
  const out = new Headers()
  if (typeof (headers as Headers).get === "function") return headers as Headers
  for (const [key, value] of Object.entries(
    headers as Record<string, string | string[] | undefined>,
  )) {
    if (value === undefined) continue
    try {
      out.set(key, Array.isArray(value) ? value.join(", ") : value)
    } catch {
      // A header name or value the platform refuses is not one we read.
    }
  }
  return out
}
