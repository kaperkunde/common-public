/**
 * Bounds on what a search answer and a page may cost: both are untrusted
 * input, from a provider or a site.
 */

/** Characters of a result's title and snippet that are passed on. */
export const WEB_SEARCH_MAX_TITLE_CHARS = 300
export const WEB_SEARCH_MAX_SNIPPET_CHARS = 600
export const WEB_SEARCH_MAX_URL_CHARS = 2_000

/** The longest a search waits for the provider. */
export const WEB_SEARCH_TIMEOUT_MS = 15_000
/** The largest answer read from a provider. */
export const WEB_SEARCH_MAX_RESPONSE_BYTES = 2 * 1024 * 1024
/** How long an answer is kept in memory for the same search again. */
export const WEB_SEARCH_CACHE_TTL_MS = 5 * 60_000
/** The most answers one search keeps in memory; the oldest go first. */
export const WEB_SEARCH_CACHE_MAX = 200

/** One page, every redirect included. */
export const PAGE_TIMEOUT_MS = 15_000
/** Redirects followed within a site; one to another site is never followed. */
export const PAGE_MAX_REDIRECTS = 5
/** What is read of a page; the rest is left unread. */
export const PAGE_MAX_BYTES = 2 * 1024 * 1024

/** A page's title as it goes in front of the text. */
export const MAX_TITLE_CHARS = 300
/** How much of an HTML page is searched for a <meta charset>. */
export const CHARSET_SNIFF_BYTES = 2048
