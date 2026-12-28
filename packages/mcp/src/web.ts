/**
 * Web search and page reading: the pure halves (the request for a search, the
 * results read from its answer, a page as Markdown), a search and a page read
 * ready to run, and two tools for an app without rules of its own.
 *
 * A subpath of its own because it needs @kaperkunde/security, turndown and
 * @mixmark-io/domino, which nothing else here does.
 */
export {
  authOf,
  buildRequest as buildSearchRequest,
  FRESHNESS,
  isSearchProvider,
  readResults as readSearchResults,
  searxngSearchUrl,
  WEB_SEARCH_PROVIDERS,
  type Freshness,
  type SearchParams,
  type SearchProvider,
  type SearchRequest,
  type SearchResult,
} from "./web/providers"
export {
  decodeBody,
  htmlToMarkdown,
  isHtml,
  looksLikeHtml,
  sliceText,
  type MarkdownOptions,
} from "./web/html"
export { type Send, type WebAnswer } from "./web/answer"
export { createWebSearch, type WebSearchOptions } from "./web/search"
export { readPage, type Page, type ReadPageOptions } from "./web/page"
export { webTools, type WebToolsOptions } from "./web/tools"
