import type {
  GrantReceivedEvent,
  ImportWaitlistRequest,
  JoinWaitlistRequest,
  WaitlistEntry,
} from "@kaperkunde/tokens"
import type { TokenCenter, WebhookHandlers } from "@kaperkunde/tokens/server"

import { decisionOf, type WaitlistDecision } from "./index"

export type WaitlistCenter = Pick<
  TokenCenter,
  | "joinWaitlist"
  | "findWaitlistEntry"
  | "importWaitlist"
  | "deleteWaitlistEntry"
>

export type WaitlistOptions = {
  /** Null when the app has no center configured (dev, tests without the stub). */
  center: () => WaitlistCenter | null
  /** What `join` answers with no center: "admit" (Study Guild) or "hold" (the others). */
  whenUnconfigured: "admit" | "hold"
  /** Default 4000 ms; slower is "unreported". */
  timeoutMs?: number
  /** The app's waiting-list mail, built with `waitingListEmail`, its mailer and its theme. */
  sendWaitingEmail: (entry: WaitlistEntry) => Promise<void>
  log?: (message: string, error?: unknown) => void
}

export type Settle = {
  /** The app's conditional flip; who to welcome while a welcome is still owed, else null. */
  admit: (
    entry: WaitlistEntry,
  ) => Promise<{ to: string; name?: string | null } | null>
  sendWelcome: (
    entry: WaitlistEntry,
    who: { to: string; name?: string | null },
  ) => Promise<void>
  markWelcomed: (entry: WaitlistEntry) => Promise<void>
}

const IMPORT_BATCH = 500

class Timeout extends Error {}

const within = <T>(work: Promise<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Timeout("The token center did not answer in time.")),
      ms,
    )
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

/**
 * The app's side of a waiting list the Token Center keeps. The app's own mark is the gate; the
 * center is asked at join and at self-heal and tells the app on acceptance. A center that is down
 * never lets anyone in and never fails a sign-up.
 */
export const createWaitlist = (options: WaitlistOptions) => {
  const timeoutMs = options.timeoutMs ?? 4000
  const log = options.log ?? (() => undefined)

  const settle = async (
    entry: WaitlistEntry,
    hooks: Settle,
  ): Promise<"welcomed" | "nothing"> => {
    const who = await hooks.admit(entry)
    if (!who) return "nothing"
    // Only an acceptance in the center welcomes; a bypass or an open list got the app's
    // ordinary sign-up mail. The welcome is still owed no more, so mark it done.
    if (entry.via !== "admin") {
      await hooks.markWelcomed(entry)
      return "nothing"
    }
    // A failed mail throws before the mark: the center redelivers and the next settle retries.
    await hooks.sendWelcome(entry, who)
    await hooks.markWelcomed(entry)
    return "welcomed"
  }

  return {
    /**
     * Report a held person (idempotent); mails only when the center created a waiting entry.
     * Never throws.
     */
    async join(input: JoinWaitlistRequest): Promise<WaitlistDecision> {
      const center = options.center()
      if (!center)
        return options.whenUnconfigured === "admit"
          ? { admitted: true, via: "unconfigured", entry: null }
          : decisionOf(null)
      try {
        const { entry, created } = await within(
          center.joinWaitlist(input),
          timeoutMs,
        )
        if (created && entry.status === "waiting") {
          try {
            await options.sendWaitingEmail(entry)
          } catch (error) {
            log("The waiting-list mail was not sent.", error)
          }
        }
        return decisionOf(entry)
      } catch (error) {
        log("The waiting list could not be reached on join.", error)
        return decisionOf(null)
      }
    },

    /** Report a bypass; never mails, never throws. */
    async admitted(
      input: Omit<JoinWaitlistRequest, "admitted"> & { via: string },
    ): Promise<void> {
      const center = options.center()
      if (!center) return
      const { via, ...rest } = input
      try {
        await within(
          center.joinWaitlist({ ...rest, admitted: { via } }),
          timeoutMs,
        )
      } catch (error) {
        log("A bypass could not be reported to the waiting list.", error)
      }
    },

    /**
     * The self-heal: what the center says about one person. Null when the center did not answer;
     * `unreported` (no entry) when it answered and has none.
     */
    async check(
      ref: { externalId: string } | { email: string },
    ): Promise<WaitlistDecision | null> {
      const center = options.center()
      if (!center) return null
      try {
        return decisionOf(
          await within(center.findWaitlistEntry(ref), timeoutMs),
        )
      } catch (error) {
        log("The waiting list could not be reached on check.", error)
        return null
      }
    },

    /**
     * Admit and welcome: the webhook and the self-heal share it. Rethrows a failed welcome mail
     * (so the webhook answers 500 and the center redelivers); `markWelcomed` follows only a sent
     * mail. A way in other than `via: "admin"` is admitted and marked without a welcome mail.
     */
    settle,

    /**
     * Forget one person's entry in the center (call it when their account is deleted), by the
     * app's id for them or by the entry's id. The wallet and its grants stay. "absent" means the
     * center has none (it counts as done, as does an unconfigured center); "unreachable" means
     * the center did not answer or refused, so ask again later. Never throws.
     */
    async forget(
      ref: { externalId: string } | { entryId: string },
    ): Promise<"deleted" | "absent" | "unreachable"> {
      const center = options.center()
      if (!center) return "absent"
      try {
        await within(center.deleteWaitlistEntry(ref), timeoutMs)
        return "deleted"
      } catch (error) {
        if (
          error instanceof Error &&
          (error as { status?: number }).status === 404
        )
          return "absent"
        log("The waiting list could not be reached on forget.", error)
        return "unreachable"
      }
    },

    /** For `webhookRoute({ handlers: { "waitlist.accepted": … } })`. */
    acceptedHandler(
      hooks: Settle,
    ): NonNullable<WebhookHandlers["waitlist.accepted"]> {
      return async (event) => {
        await settle(event.data.entry, hooks)
      }
    },

    /** Backfill in batches of 500; never mails, never grants. */
    async importAll(
      entries: ImportWaitlistRequest["entries"],
    ): Promise<{ created: number; updated: number }> {
      const center = options.center()
      if (!center) throw new Error("importAll: no token center is configured.")
      let created = 0
      let updated = 0
      for (let i = 0; i < entries.length; i += IMPORT_BATCH) {
        const done = await center.importWaitlist({
          entries: entries.slice(i, i + IMPORT_BATCH),
        })
        created += done.created
        updated += done.updated
      }
      return { created, updated }
    },
  }
}

const CHECKED_AT_MAX = 10_000
const checkedAt = new Map<string, number>()

/**
 * An in-process throttle for the self-heal: true when `key` has not been checked within
 * `everyMs` (default 10 minutes), and records it. The map is capped; the oldest keys go first.
 */
export const shouldCheck = (
  key: string,
  everyMs = 10 * 60 * 1000,
  now = Date.now(),
): boolean => {
  const last = checkedAt.get(key)
  if (last !== undefined && now - last < everyMs) return false
  checkedAt.delete(key)
  checkedAt.set(key, now)
  while (checkedAt.size > CHECKED_AT_MAX) {
    const oldest = checkedAt.keys().next().value
    if (oldest === undefined) break
    checkedAt.delete(oldest)
  }
  return true
}

/** Whether a `grant.received` is a waiting-list bonus the welcome mail already names. */
export const bonusAnnouncedByWelcome = (event: GrantReceivedEvent): boolean =>
  event.data.waitlist?.welcomeMail === true
