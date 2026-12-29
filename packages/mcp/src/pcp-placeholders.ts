import type { StringPlaceholder } from "./validate"

/**
 * How PCP's placeholders look: what stands in a call's arguments, or in an
 * answer, for a value PCP keeps.
 *
 * - `{"$result": id}`, a kept result, which PCP replaces with its content
 *   before the call is sent; with `as` ("text" or "base64") in that form.
 *   Where a tool takes a file, `name` and `type` say what to send it as, and
 *   a program may pass on a handle whole, as PCP wrote it into an answer
 *   (`size`, `length`, `preview`, `readableUntil`).
 * - `{"$secret": name}`, one of the owner's secrets, which PCP fills in
 *   itself; with `part` ("username" or "password") for one half of a login.
 * - `[kept: <id or path>]` and `[secret: <name>]`, the text PCP shows where
 *   it kept a result or a secret back.
 *
 * An object with any other key is data of its own, which PCP sends as it is.
 */

/** A kept result, where a string goes. */
export type KeptResultHandle = { $result: string; as?: "text" | "base64" }

/** One of the owner's secrets, where a string goes. */
export type SecretHandle = { $secret: string; part?: "password" | "username" }

const MAX_RESULT_ID_CHARS = 64
const MAX_SECRET_NAME_CHARS = 200

const FILE_KEYS = new Set([
  "$result",
  "as",
  "name",
  "type",
  "size",
  "length",
  "preview",
  "readableUntil",
])

const PLACEHOLDER_TEXT = /\[(?:kept|secret): [^\]\r\n]{1,200}\]/

type Json = Record<string, unknown>

function isRecord(value: unknown): value is Json {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function isText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max
}

/** Whether a value is `{"$result": id}`, with `as` or without. */
export function isKeptResultHandle(value: unknown): value is KeptResultHandle {
  return (
    isRecord(value) &&
    isText(value.$result, MAX_RESULT_ID_CHARS) &&
    Object.keys(value).every((key) => key === "$result" || key === "as") &&
    (value.as === undefined || value.as === "text" || value.as === "base64")
  )
}

/** Whether a value is `{"$secret": name}`, with `part` or without. */
export function isSecretHandle(value: unknown): value is SecretHandle {
  return (
    isRecord(value) &&
    isText(value.$secret, MAX_SECRET_NAME_CHARS) &&
    Object.keys(value).every((key) => key === "$secret" || key === "part") &&
    (value.part === undefined ||
      value.part === "password" ||
      value.part === "username")
  )
}

/** A kept result, for `placeholders`: it stands for a string anywhere. */
export const KEPT_RESULT_PLACEHOLDER: StringPlaceholder = {
  matches: isKeptResultHandle,
  name: "a kept result's handle",
}

/** A secret, for `placeholders`: only where `allowedAt` lets one in. */
export function secretPlaceholder(
  allowedAt: (pointer: string) => boolean,
): StringPlaceholder {
  return { matches: isSecretHandle, allowedAt }
}

/** The text for a kept result, by its id or its path in the answer. */
export function keptText(idOrPath: string): string {
  return `[kept: ${idOrPath}]`
}

/** The text for a secret, by its name. */
export function secretText(name: string): string {
  return `[secret: ${name}]`
}

/** A kept result as a file argument may name it, a handle included. */
function namesKeptResult(value: Json): boolean {
  return (
    isText(value.$result, MAX_RESULT_ID_CHARS) &&
    Object.keys(value).every((key) => FILE_KEYS.has(key))
  )
}

/**
 * Whether a JSON value holds one of PCP's placeholders, as an object or as
 * text, at any depth, in keys as well as in values. The whole value is looked
 * through, without recursion, however deep or large it is.
 */
export function holdsPcpPlaceholder(value: unknown): boolean {
  const waiting: unknown[] = [value]

  while (waiting.length > 0) {
    const next = waiting.pop()

    if (typeof next === "string") {
      if (PLACEHOLDER_TEXT.test(next)) {
        return true
      }
    } else if (Array.isArray(next)) {
      for (const item of next) {
        waiting.push(item)
      }
    } else if (isRecord(next)) {
      if (namesKeptResult(next) || isSecretHandle(next)) {
        return true
      }

      for (const [key, item] of Object.entries(next)) {
        waiting.push(key, item)
      }
    }
  }

  return false
}
