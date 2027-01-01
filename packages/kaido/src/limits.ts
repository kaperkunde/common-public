/** What Kaido's intake takes. No imports: the form uses these in the browser. */

export const MAX_TEXT = 10_000
export const MAX_REPORTER = 200
export const MAX_EMAIL = 320
export const MAX_METADATA_KEYS = 20
export const MAX_METADATA_KEY = 100
export const MAX_METADATA_VALUE = 500
export const MAX_BODY_BYTES = 64 * 1024
export const MAX_LOGS = 5
export const MAX_LOG_NAME = 100
/** The text of all logs together, in UTF-8. */
export const MAX_LOGS_BYTES = 1024 * 1024
/** A request with logs: JSON writes a quote or a line break as two bytes. */
export const MAX_BODY_BYTES_WITH_LOGS = MAX_BODY_BYTES + 2 * MAX_LOGS_BYTES
