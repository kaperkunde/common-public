import type { WaitlistBonus, WaitlistEntry } from "@kaperkunde/tokens"

export type {
  ImportWaitlistRequest,
  JoinWaitlistRequest,
  WaitlistAcceptedEvent,
  WaitlistBonus,
  WaitlistEntry,
  WaitlistStatus,
  WaitlistVia,
} from "@kaperkunde/tokens"

/** What the center says about one person, as the app acts on it. */
export type WaitlistDecision =
  | { admitted: true; via: string; entry: WaitlistEntry | null }
  | { admitted: false; status: "waiting" | "rejected"; entry: WaitlistEntry }
  /** The center was not asked or did not answer: hold, and ask again later. */
  | { admitted: false; status: "unreported"; entry: null }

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
