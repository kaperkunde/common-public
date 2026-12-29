/**
 * What looks like a credential in a session's words or in a setup, so it
 * is withheld or refused whole. Never a reason to show the rest.
 */

/** A sign-in code as an owner pastes it: code#state. */
const SIGN_IN_CODE = /[A-Za-z0-9_-]{8,}#[A-Za-z0-9_-]{8,}/
/** An OAuth or API token with a known vendor prefix. */
const PREFIXED =
  /\b(?:sk-ant-[A-Za-z0-9]+-|sk-(?:proj-)?[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[abpr]-[A-Za-z0-9-]{10,})/
/** A long run of letters and digits with both in it. */
const LONG_TOKEN =
  /(?<![A-Za-z0-9_])(?=[A-Za-z0-9_]*[0-9])(?=[A-Za-z0-9_]*[A-Za-z])[A-Za-z0-9_]{32,}/

/**
 * Whether text holds something that looks like a credential: a key block,
 * a Bearer value, a vendor token, a sign-in code, or a long run of letters
 * and digits with both in it.
 */
export function holdsSecret(text: string): boolean {
  return (
    /-----BEGIN [^-]+-----/.test(text) ||
    /Bearer\s+[^\s"']{8,}/i.test(text) ||
    PREFIXED.test(text) ||
    SIGN_IN_CODE.test(text) ||
    LONG_TOKEN.test(text)
  )
}

/** Masks what must never reach a log or an error: tokens, codes, keys. */
export function redact(text: string): string {
  return text
    .replace(/-----BEGIN [^-]+-----[\s\S]*?-----END [^-]+-----/g, "[key]")
    .replace(/Bearer\s+\S+/gi, "Bearer [token]")
    .replace(/sk-ant-[A-Za-z0-9]+-[A-Za-z0-9_-]+/g, "[token]")
    .replace(/[A-Za-z0-9_-]{8,}#[A-Za-z0-9_-]{8,}/g, "[code]")
    .replace(/(?:[A-Za-z0-9_-]{32,}|[A-Za-z0-9+/]{60,}={0,2})/g, "[token]")
}
