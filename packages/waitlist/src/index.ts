import type {
  InviteOutcome,
  InviteRefusal,
  WaitlistBonus,
  WaitlistEntry,
} from "@kaperkunde/tokens"

export type {
  InviteCheck,
  InviteKind,
  InviteOutcome,
  InviteRefusal,
  Referral,
  ReferralAllowanceView,
  ReferralLink,
  ReferralProgram,
  ReferralStats,
  ImportWaitlistRequest,
  JoinWaitlistRequest,
  WaitlistAcceptedEvent,
  WaitlistBonus,
  WaitlistEntry,
  WaitlistStatus,
  WaitlistVia,
} from "@kaperkunde/tokens"

/** A join's invite: what the center said, or that it could not be asked. */
export type InviteResult = InviteOutcome | { status: "unchecked" }

/** What the center says about one person, as the app acts on it. */
export type WaitlistDecision =
  | { admitted: true; via: string; entry: WaitlistEntry | null }
  | { admitted: false; status: "waiting" | "rejected"; entry: WaitlistEntry }
  /** The center was not asked or did not answer: hold, and ask again later. */
  | { admitted: false; status: "unreported"; entry: null }

/** A decision from a join that carried an invite code also says what the code did. */
export type JoinDecision = WaitlistDecision & { invite?: InviteResult }

/**
 * Read an entry as a decision. No entry is "unreported", which an app treats as holding: only an
 * `accepted` entry lets anybody in.
 */
export const decisionOf = (entry: WaitlistEntry | null): WaitlistDecision => {
  if (!entry) return { admitted: false, status: "unreported", entry: null }
  if (entry.status === "accepted")
    return { admitted: true, via: entry.via ?? "admin", entry }
  return { admitted: false, status: entry.status, entry }
}

/** The bonus in all, across providers (micro-dollars). */
export const bonusMicros = (bonus: readonly WaitlistBonus[]): number =>
  bonus.reduce((sum, row) => sum + (row.micros > 0 ? row.micros : 0), 0)

/** The query parameter an invite link carries (`/signup?invite=CODE`). */
export const INVITE_PARAM = "invite"

const CODE_INPUT = /^[A-Za-z0-9-]{4,64}$/

/**
 * A code in its one comparable form: trimmed, upper case, whitespace and dashes removed. The
 * center looks codes up this way, so `ab3-DEF`, `AB3DEF` and ` ab3def ` are one code.
 */
export const canonicalCode = (value: string | null | undefined): string =>
  (value ?? "").replace(/[\s-]/g, "").toUpperCase()

/** Whether `value` looks like a code at all (4 to 64 letters, digits and dashes). Says nothing of whether it works. */
export const isCodeShape = (value: string | null | undefined): boolean => {
  const text = (value ?? "").trim()
  return CODE_INPUT.test(text) && canonicalCode(text).length >= 4
}

/** A code as people read it: twelve characters as `XXXX-XXXX-XXXX`, anything else as its canonical form. */
export const displayCode = (value: string): string => {
  const code = canonicalCode(value)
  return code.length === 12 ? (code.match(/.{4}/g) as string[]).join("-") : code
}

/**
 * The code a sign-up link carries (`?invite=`), canonical, or "" when there is none or it is not
 * a code. Pass `params.get(INVITE_PARAM)`.
 */
export const inviteFromSearch = (value: string | null | undefined): string =>
  isCodeShape(value) ? canonicalCode(value) : ""

/** Said when the center could not be asked about a code. */
export const UNCHECKED_TEXT =
  "We could not check that code just now. Please try again."

/** One set of words for why a code did not bring someone in. `appName` is for `no_allowance`. */
export const inviteRefusalText = (
  reason: InviteRefusal,
  options: { appName?: string | null } = {},
): string => {
  switch (reason) {
    case "other_address":
      return "That invite was sent to another address. Sign up with that one."
    case "own_code":
      return "That's your own invite."
    case "no_allowance":
      return `${options.appName?.trim() || "That person"} has no invites left.`
    default:
      return "That invite code doesn't work: it is unknown, used up, expired or withdrawn."
  }
}
