/**
 * Collapses the many hostnames one place can arrive under into a single group.
 *
 * Facebook and LinkedIn wrap outbound links in redirect shims, phones get the
 * `m.` and `lm.` hosts, and a `utm_source` tag is whatever the person writing
 * the link typed. Left alone, one source lands in four groups and none of them
 * is big enough to survive a top-N cut.
 */
const SOURCE_ALIASES: Array<[RegExp, string]> = [
  [/(^|\.)facebook\.com$|^(fb|facebook)$/, "facebook"],
  [/(^|\.)instagram\.com$|^(ig|instagram)$/, "instagram"],
  [/(^|\.)linkedin\.com$|^lnkd\.in$|^(li|linkedin)$/, "linkedin"],
  [/(^|\.)(twitter|x)\.com$|^t\.co$|^(tw|x|twitter)$/, "twitter/x"],
  [/(^|\.)reddit\.com$|^reddit$/, "reddit"],
  [/(^|\.)youtube\.com$|^youtu\.be$|^youtube$/, "youtube"],
  [/(^|\.)google\.[a-z.]{2,}$|^google$/, "google"],
  [/(^|\.)bing\.com$|^bing$/, "bing"],
  [/(^|\.)duckduckgo\.com$|^duckduckgo$/, "duckduckgo"],
]

/** "" means nothing identified the visit (a typed address, a bookmark): "direct". */
export function canonicalSource(raw: string | null | undefined): string {
  const value = (raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
  if (!value) return "direct"
  return SOURCE_ALIASES.find(([pattern]) => pattern.test(value))?.[1] ?? value
}

/** The source of a visit: the campaign tag when the link carried one, else the referring site. */
export function sourceOf(input: {
  utmSource?: string | null
  referrerHost?: string | null
}): string {
  return canonicalSource(input.utmSource?.trim() || input.referrerHost)
}
