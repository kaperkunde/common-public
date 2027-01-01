import { isIP } from "node:net"

/**
 * Takes out of a text what a report must not carry: email and IP addresses,
 * anything shaped like a secret, the query and fragment of a URL, and the
 * words the app names. It is a net under the app, not a promise: a name the
 * app does not pass in is not recognised.
 *
 * Every pattern is bounded, since the text can be anybody's.
 */

/** Longer texts are cut to this before they are read; a report holds 10,000. */
const MAX_INPUT = 100_000
/** Read of a log beyond what is kept, since redacting can make it shorter. */
const LOG_MARGIN = 64 * 1024
/** No private key is longer. */
const MAX_PRIVATE_KEY = 20_000

const ADDRESS = "[address]"
const SECRET = "[secret]"
const HIDDEN = "[hidden]"
const REMOVED = "[removed]"

const EMAIL =
  /[\p{L}\p{N}._%+'-]{1,256}(?:@|%40)[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){0,8}\.\p{L}{2,63}/gu
const IPV4 = /(?<![\w.])\d{1,3}(?:\.\d{1,3}){3}(?![\w]|\.\d)/g
const IPV6 = /(?<![\w:.])[\da-f:]{2,39}(?![\w:])/gi

const PRIVATE_KEY =
  /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]{0,40}PRIVATE KEY-----|$)/g
/** user:password@ in front of a host. */
const USERINFO = /([a-z][a-z\d+.-]{0,20}:\/\/)[^\s/@"'<>]{1,500}@/gi
/** Looks ahead for the dot once per word: a long word without one stays quick. */
const JWT =
  /(?<![\w-])(?=[\w-]+\.[\w-]{5})([\w-]*?\b)eyJ[\w-]{5,}\.[\w-]{5,}(?:\.[\w-]*)?/g
const SCHEME =
  /\b(Bearer|Basic)\s+(?:[\w.~+/=-]{20,}|(?=[a-z.~+/=_-]{0,20}\d)[\w.~+/=-]{8,})/gi
/** Keys that say what they are: sk-…, ghp_…, kd_live_…, whsec_…. */
const PREFIXED =
  /\b(?:sk|pk|rk|tk|kd|whsec|gh[pousr]|github_pat|glpat|xox[a-z]|npm|hf)[_-](?=[a-z_-]{0,64}\d)[\w-]{12,}/gi
const CLOUD_KEY = /\b(?:(?:AKIA|ASIA)[A-Z\d]{16}|AIza[\w-]{30,})/g

const SECRET_NAME =
  "[\\w-]{0,40}(?:passw(?:or)?d|passphrase|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|authorization|cookie)"
/** password=x, "token":"x", api_key = x. */
const ASSIGNED = new RegExp(
  `(?<![\\w-])(${SECRET_NAME}(?:\\s{0,3}=\\s{0,3}["']?|["']\\s{0,3}:\\s{0,3}["']?|\\s{0,3}:\\s{0,3}["']))[^\\s"',;&]+`,
  "gi",
)
/** "token: abc123" in prose: only what has a digit, so "invalid token: expired" stays. */
const SAID = new RegExp(
  `(?<![\\w-])(${SECRET_NAME}\\s{0,3}:\\s{0,3})(?=[^\\s\\d]{0,64}\\d)[^\\s"',;&]{6,}`,
  "gi",
)
const PASSWORD_SAID = /\b(passw(?:or)?d(?:\s+is)?\s{0,3}:\s{0,3})[^\s"',;&]+/gi

const URL_TAIL = /(\bhttps?:\/\/[^\s?#"'<>]{1,2000})([?#])[^\s"'<>)\]]+/gi
/** The query of a bare path, or of anything else with ?name=. */
const QUERY = /\?[\w.%~+[\]-]{1,200}=[^\s"'<>)]*/g

const patterns = (text: string): string =>
  text
    .replace(PRIVATE_KEY, SECRET)
    .replace(URL_TAIL, `$1$2${REMOVED}`)
    .replace(QUERY, `?${REMOVED}`)
    .replace(USERINFO, `$1${SECRET}@`)
    .replace(JWT, `$1${SECRET}`)
    .replace(SCHEME, `$1 ${SECRET}`)
    .replace(PREFIXED, SECRET)
    .replace(CLOUD_KEY, SECRET)
    .replace(ASSIGNED, `$1${SECRET}`)
    .replace(PASSWORD_SAID, `$1${SECRET}`)
    .replace(SAID, `$1${SECRET}`)
    .replace(EMAIL, ADDRESS)
    .replace(IPV4, (found) => (isIP(found) ? ADDRESS : found))
    // abc::def is an address too, but more often a name in code.
    .replace(IPV6, (found) =>
      /\d/.test(found) && isIP(found) ? ADDRESS : found,
    )

const clean = (text: string): string =>
  text
    // Terminal colours: the rest of one would stick to the word after it.
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[\d;?]{0,32}[a-z]/gi, "")
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")
    .replace(/\p{Surrogate}/gu, "\ufffd")
    .normalize("NFC")
    .trim()

/** Control characters out (tabs and line breaks stay), one spelling, ends trimmed. */
export const cleanText = (text: string): string =>
  clean(text.slice(0, MAX_INPUT))

/** At most `max` characters, never half of a pair. */
export const clip = (text: string, max: number): string =>
  text.length <= max ? text : text.slice(0, max).replace(/[\ud800-\udbff]$/, "")

const wordPattern = (words: readonly string[]): RegExp | null => {
  const forms = words.flatMap((word) => {
    const cleaned = cleanText(word)
    // A phrase with an address in it reads differently once that is out.
    return [cleaned, patterns(cleaned)]
  })
  const known = [...new Set(forms)]
    .filter(
      (word) =>
        word.length >= 2 && ![ADDRESS, SECRET, HIDDEN, REMOVED].includes(word),
    )
    .sort((a, b) => b.length - a.length)
  if (known.length === 0) return null
  const any = known
    .map((word) =>
      word.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&").replace(/\s+/g, "\\s+"),
    )
    .join("|")
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${any})(?![\\p{L}\\p{N}])`, "giu")
}

const redactWhole = (text: string, hide: readonly string[]): string => {
  const out = patterns(clean(text))
  const words = wordPattern(hide)
  return words ? out.replace(words, HIDDEN) : out
}

/**
 * `text` as a report may carry it. `hide` holds the app's own words: names,
 * chat lines, codes. They are matched whole and in any case; one character
 * alone is ignored.
 */
export const redact = (text: string, hide: readonly string[] = []): string =>
  redactWhole(text.slice(0, MAX_INPUT), hide)

/**
 * The end of a long text, without what the cut made unrecognisable: the rest
 * of a line whose start is gone, and of a private key whose first line is.
 */
const endOf = (text: string, max: number): string => {
  if (text.length <= max) return text
  const rest = text.slice(-max)
  const line = rest.search(/[\r\n]/)
  if (line < 0) return ""
  const lines = rest.slice(line)
  const key = lines
    .slice(0, MAX_PRIVATE_KEY)
    .search(/-----(?:BEGIN|END) [A-Z ]{0,40}PRIVATE KEY-----/)
  return key >= 0 && lines.startsWith("-----END", key)
    ? lines.slice(key)
    : lines
}

/**
 * A log as a report may carry it: redacted like any text, and only its last
 * `maxBytes` of UTF-8. It is redacted before the last cut, which could
 * otherwise part a secret from the name that gives it away.
 */
export const redactLog = (
  text: string,
  hide: readonly string[],
  maxBytes: number,
): string => {
  const bytes = Buffer.from(
    redactWhole(endOf(text, maxBytes + LOG_MARGIN), hide),
  )
  let start = Math.max(0, bytes.length - maxBytes)
  // Never from the middle of a character.
  while (start > 0 && (bytes[start]! & 0xc0) === 0x80) start++
  return bytes.toString("utf8", start)
}
