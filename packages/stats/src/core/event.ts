import {
  ATTR_KEY_PATTERN,
  COUNTRY_PATTERN,
  EVENT_NAME_PATTERN,
  FUNNEL_KEY_PATTERN,
  JOURNEY_PATTERN,
  MAX_ATTR_VALUE,
  MAX_ATTRS,
  MAX_HOST,
  MAX_PATH,
  MAX_REF,
  MAX_UA_PART,
  MAX_UTM,
  VISITOR_PATTERN,
} from "./types"

const DEVICES = new Set(["desktop", "mobile", "tablet"])

type Rule = (value: unknown) => boolean

const isText = (max: number, min = 0): Rule => {
  return (value) =>
    typeof value === "string" && value.length >= min && value.length <= max
}
const matches = (pattern: RegExp): Rule => {
  return (value) => typeof value === "string" && pattern.test(value)
}

/** What each field must be, as the Token Center reads it. Optional fields may be absent. */
const FIELDS: Record<string, { rule: Rule; required?: boolean }> = {
  id: { rule: isText(64) },
  ts: { rule: isText(40) },
  host: { rule: isText(MAX_HOST, 1), required: true },
  kind: {
    rule: (v) => v === "pageview" || v === "event",
    required: true,
  },
  name: { rule: matches(EVENT_NAME_PATTERN) },
  path: {
    rule: (v) => isText(MAX_PATH)(v) && (v as string).startsWith("/"),
    required: true,
  },
  visitor: { rule: matches(VISITOR_PATTERN), required: true },
  journey: { rule: matches(JOURNEY_PATTERN) },
  funnel: { rule: matches(FUNNEL_KEY_PATTERN) },
  step: { rule: matches(EVENT_NAME_PATTERN) },
  referrerHost: { rule: isText(MAX_HOST) },
  utmSource: { rule: isText(MAX_UTM) },
  utmMedium: { rule: isText(MAX_UTM) },
  utmCampaign: { rule: isText(MAX_UTM) },
  ref: { rule: isText(MAX_REF) },
  // Strict on purpose: a center from before kaperkunde/tokens#20 refused "".
  country: {
    rule: (v) => typeof v === "string" && COUNTRY_PATTERN.test(v.toUpperCase()),
  },
  device: { rule: (v) => typeof v === "string" && DEVICES.has(v) },
  browser: { rule: isText(MAX_UA_PART) },
  os: { rule: isText(MAX_UA_PART) },
  entry: { rule: (v) => typeof v === "boolean" },
  attrs: {
    rule: (v) => {
      if (!v || typeof v !== "object" || Array.isArray(v)) return false
      const entries = Object.entries(v)
      return (
        entries.length <= MAX_ATTRS &&
        entries.every(
          ([key, value]) =>
            ATTR_KEY_PATTERN.test(key) && isText(MAX_ATTR_VALUE)(value),
        )
      )
    },
  },
}

/**
 * Why the Token Center would drop this event as `invalid`, or undefined when
 * it would take it (whether its host is one of the app's sites is the center's
 * to say). The tracker only builds events that pass; the test sink drops the
 * rest, as the center does.
 */
export function statsEventProblem(event: unknown): string | undefined {
  if (!event || typeof event !== "object" || Array.isArray(event))
    return "not an object"
  const record = event as Record<string, unknown>
  for (const [field, { rule, required }] of Object.entries(FIELDS)) {
    const value = record[field]
    if (value === undefined) {
      if (required) return `${field} is missing`
      continue
    }
    if (!rule(value)) return `${field} is not valid`
  }
  if ((record.funnel === undefined) !== (record.step === undefined))
    return "funnel and step go together"
  if (record.kind === "event" && !record.name && !record.step)
    return "an event needs a name or a step"
  if (
    typeof record.ts === "string" &&
    Number.isNaN(new Date(record.ts).getTime())
  )
    return "ts is not a time"
  return undefined
}
