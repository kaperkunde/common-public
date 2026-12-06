import {
  centerUnavailable,
  isTokenError,
  type GrantReceivedEvent,
  type ImportInvitesRequest,
  type ImportInvitesResponse,
  type ImportWaitlistRequest,
  type InviteCheck,
  type JoinWaitlistRequest,
  type QualifyReferralsRequest,
  type QualifyReferralsResponse,
  type RecordReferralRequest,
  type RecordReferralResponse,
  type ReferralAllowanceView,
  type ReferralLink,
  type ReferralLinkResponse,
  type ReferralPage,
  type ReferralProgram,
  type ReferralStats,
  type WaitlistEntry,
} from "@kaperkunde/tokens"
import type {
  ReferralsQuery,
  TokenCenter,
  WebhookHandlers,
} from "@kaperkunde/tokens/server"

import {
  signupAlertEmail,
  signupDigestEmail,
  type WaitlistEmail,
} from "./emails"
import { decisionOf, type JoinDecision, type WaitlistDecision } from "./index"

export type WaitlistCenter = Pick<
  TokenCenter,
  | "joinWaitlist"
  | "findWaitlistEntry"
  | "importWaitlist"
  | "deleteWaitlistEntry"
  | "checkInvite"
  | "importInvites"
  | "referralProgram"
  | "referralLinks"
  | "referralLink"
  | "setReferralLinkActive"
  | "recordReferral"
  | "qualifyReferrals"
  | "listReferrals"
  | "referralStats"
  | "forgetReferrals"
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
const PROGRAM_TTL_MS = 5 * 60 * 1000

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

  const need = (): WaitlistCenter => {
    const center = options.center()
    if (!center)
      throw centerUnavailable(undefined, "No token center is configured.")
    return center
  }

  const bounded = <T>(work: Promise<T>): Promise<T> =>
    within(work, timeoutMs).catch((error: unknown) => {
      throw error instanceof Timeout
        ? centerUnavailable(error, error.message)
        : error
    })

  let program: { at: number; value: ReferralProgram | null } | null = null

  const referrals = {
    /** The app's issuing referral program (`null` when it has none), kept five minutes in this process. */
    async program(): Promise<ReferralProgram | null> {
      if (program && Date.now() - program.at < PROGRAM_TTL_MS)
        return program.value
      const value = await bounded(need().referralProgram())
      program = { at: Date.now(), value }
      return value
    },
    /** A user's link in `scope` (made if missing) and their allowance. */
    async link(input: {
      userId: string
      scope?: string | null
      label?: string | null
    }): Promise<ReferralLinkResponse> {
      return bounded(need().referralLink(input))
    },
    /** A user's links (all scopes, or one) and their allowance (`null` without a program). */
    async links(
      userId: string,
      scope?: string | null,
    ): Promise<{
      links: ReferralLink[]
      allowance: ReferralAllowanceView | null
    }> {
      return bounded(need().referralLinks(userId, scope))
    },
    /** A one-use code for `email`, taken from the user's allowance. */
    async personalCode(input: {
      userId: string
      email: string
      scope?: string | null
      label?: string | null
    }): Promise<ReferralLinkResponse> {
      return bounded(need().referralLink(input))
    },
    /** Pause or resume a user's link(s) (Study Guild: left or rejoined a guild). Answers how many changed. */
    async setActive(input: {
      userId: string
      scope?: string | null
      active: boolean
    }): Promise<number> {
      return (await bounded(need().setReferralLinkActive(input))).changed
    },
    /** A referral without a join: by code or by referrer; with `admit`, the friend's entry is accepted too. */
    async record(
      request: RecordReferralRequest,
    ): Promise<RecordReferralResponse> {
      return bounded(need().recordReferral(request))
    },
    /** The friend reached the app's milestone. */
    async qualify(
      request: QualifyReferralsRequest,
    ): Promise<QualifyReferralsResponse> {
      return bounded(need().qualifyReferrals(request))
    },
    async stats(input: {
      userId: string
      scope?: string | null
    }): Promise<ReferralStats> {
      return bounded(need().referralStats(input.userId, input.scope))
    },
    async list(query?: ReferralsQuery): Promise<ReferralPage> {
      return bounded(need().listReferrals(query))
    },
    /**
     * Account deletion: forget what the center holds of this person's referrals. "absent" when
     * there is no center; "unreachable" when it did not answer (ask again later). Never throws.
     */
    async forget(
      userId: string,
    ): Promise<"deleted" | "absent" | "unreachable"> {
      const center = options.center()
      if (!center) return "absent"
      try {
        await bounded(center.forgetReferrals(userId))
        return "deleted"
      } catch (error) {
        if (isTokenError(error) && error.status === 404) return "absent"
        log(`Referrals of ${userId} could not be forgotten.`)
        return "unreachable"
      }
    },
  }

  return {
    /**
     * Report a held person (idempotent); mails only when the center created a waiting entry.
     * Never throws.
     */
    async join(input: JoinWaitlistRequest): Promise<JoinDecision> {
      const center = options.center()
      const asked = Boolean(input.invite)
      if (!input.invite) {
        const { invite: _none, ...rest } = input
        input = rest
      }
      const unchecked = asked
        ? { invite: { status: "unchecked" as const } }
        : {}
      if (!center)
        return options.whenUnconfigured === "admit"
          ? { admitted: true, via: "unconfigured", entry: null, ...unchecked }
          : { ...decisionOf(null), ...unchecked }
      try {
        const { entry, created, invite } = await within(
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
        // A code that was asked about and not answered (an older center) is unchecked, never ok.
        return {
          ...decisionOf(entry),
          ...(asked
            ? { invite: invite ?? { status: "unchecked" as const } }
            : {}),
        }
      } catch (error) {
        log("The waiting list could not be reached on join.", error)
        return { ...decisionOf(null), ...unchecked }
      }
    },

    /**
     * Would this code let this address in now? Takes no use. `null` when the center was not
     * asked or did not answer: say {@link UNCHECKED_TEXT}, never a local guess. Never throws.
     */
    async checkInvite(
      code: string,
      email?: string | null,
    ): Promise<InviteCheck | null> {
      const center = options.center()
      if (!center || !code) return null
      try {
        return await within(center.checkInvite(code, email), timeoutMs)
      } catch (error) {
        log("The center could not be asked about an invite code.", error)
        return null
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

    /**
     * The app's side of referrals. Unlike `join` and `check` these throw a `TokenCenterError`
     * when the center cannot be reached (an unconfigured center is `center_unavailable` too):
     * the caller decides whether that fails its request or waits for a retry. `forget` never
     * throws.
     */
    referrals,

    /** For `webhookRoute({ handlers: { "referral.qualified": … } })`. The handler must be idempotent on `event.data.referral.id`. */
    referralQualifiedHandler(
      onQualified: NonNullable<WebhookHandlers["referral.qualified"]>,
    ): NonNullable<WebhookHandlers["referral.qualified"]> {
      return (event) => onQualified(event)
    },

    /** For `webhookRoute({ handlers: { "invite.send": … } })`: mail the personal invite the admin asked for. */
    inviteSendHandler(
      send: NonNullable<WebhookHandlers["invite.send"]>,
    ): NonNullable<WebhookHandlers["invite.send"]> {
      return (event) => send(event)
    },

    /**
     * Backfill invite codes, referrals and allowances: codes first, then the referrals that
     * name them, then allowances, each in batches of 500. Idempotent; never mails or grants.
     */
    async importInvites(
      request: ImportInvitesRequest,
    ): Promise<ImportInvitesResponse> {
      const center = need()
      const total: ImportInvitesResponse = {
        campaigns: 0,
        created: 0,
        joined: 0,
        updated: 0,
        redemptions: 0,
        referrals: 0,
        allowances: 0,
        refused: [],
      }
      const add = (done: ImportInvitesResponse) => {
        total.campaigns += done.campaigns
        total.created += done.created
        total.joined += done.joined
        total.updated += done.updated
        total.redemptions += done.redemptions
        total.referrals += done.referrals
        total.allowances += done.allowances
        total.refused.push(...done.refused)
      }
      for (const key of ["codes", "referrals", "allowances"] as const) {
        const rows = request[key] ?? []
        for (let i = 0; i < rows.length; i += IMPORT_BATCH)
          add(
            await center.importInvites({
              [key]: rows.slice(i, i + IMPORT_BATCH),
            }),
          )
      }
      return total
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

type Waitlist = ReturnType<typeof createWaitlist>

export type ReferralRoutesOptions = {
  /**
   * Who is asking, from the app's own session. `null` answers 401; a `Response` is sent as it is
   * (Study Guild: a held member, or no stack in `scope`, answers 403). The browser never says who
   * it is, so no body or query can name another user.
   */
  userOf: (
    request: Request,
    scope: string | null,
  ) =>
    { id: string } | Response | null | Promise<{ id: string } | Response | null>
  waitlist: Waitlist
  /** Where the handler is mounted. Default `/api/referrals`. */
  basePath?: string
}

const refer = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } })

const problem = (status: number, code: string, message: string) =>
  refer(status, { error: { code, message } })

const text = (value: unknown, max: number): string | null | undefined =>
  value === undefined || value === null
    ? undefined
    : typeof value === "string" && value.length <= max
      ? value
      : null

/**
 * The browser-facing half of referral links, for an app to mount (the `tokenRoutes` pattern: a Web
 * `Request → Response` handler; wrap with `nodeHandler` from `@kaperkunde/tokens/server` in the
 * pages router).
 *
 * - `GET <base>/links?scope=` answers `{ links, allowance, stats }` for the signed-in user.
 * - `POST <base>/links` with `{ scope?, label?, email? }` makes (or finds) the user's link, or with
 *   `email` a one-use code for that address; answers the center's `{ link, allowance }`.
 */
export function referralRoutes(
  options: ReferralRoutesOptions,
): (request: Request) => Promise<Response> {
  const base = (options.basePath ?? "/api/referrals").replace(/\/+$/, "")
  const { waitlist } = options
  return async (request) => {
    try {
      const url = new URL(request.url)
      if (url.pathname.replace(/\/+$/, "") !== `${base}/links`)
        return problem(404, "not_found", "No such endpoint.")
      if (request.method !== "GET" && request.method !== "POST")
        return problem(405, "invalid_request", "Method not allowed.")

      let input: Record<string, unknown> = {}
      if (request.method === "POST") {
        try {
          const raw = await request.text()
          input = raw.trim() ? JSON.parse(raw) : {}
        } catch {
          return problem(400, "invalid_request", "Body is not JSON.")
        }
        if (typeof input !== "object" || input === null || Array.isArray(input))
          return problem(400, "invalid_request", "Body must be a JSON object.")
      }
      const scope =
        request.method === "GET"
          ? (url.searchParams.get("scope") ?? undefined)
          : input.scope
      const scopeText = text(scope, 200)
      const label = text(input.label, 120)
      const email = text(input.email, 320)
      if (scopeText === null || label === null || email === null)
        return problem(
          400,
          "invalid_request",
          "scope, label or email is not valid.",
        )

      const user = await options.userOf(request, scopeText ?? null)
      if (user instanceof Response) return user
      if (!user?.id)
        return problem(401, "unauthenticated", "Sign in to continue.")

      if (request.method === "GET") {
        const [{ links, allowance }, stats] = await Promise.all([
          waitlist.referrals.links(user.id, scopeText ?? null),
          waitlist.referrals.stats({
            userId: user.id,
            scope: scopeText ?? null,
          }),
        ])
        return refer(200, { links, allowance, stats })
      }
      if (email !== undefined) {
        if (!email.includes("@"))
          return problem(400, "invalid_request", "A valid email is needed.")
        return refer(
          200,
          await waitlist.referrals.personalCode({
            userId: user.id,
            email,
            scope: scopeText ?? null,
            label: label ?? null,
          }),
        )
      }
      return refer(
        200,
        await waitlist.referrals.link({
          userId: user.id,
          scope: scopeText ?? null,
          label: label ?? null,
        }),
      )
    } catch (error) {
      if (isTokenError(error))
        return refer(error.status, { error: error.detail })
      console.error("[waitlist] referral route failed", error)
      return problem(500, "internal_error", "Something went wrong.")
    }
  }
}

export type SignupAlertOptions = {
  appName: string
  siteUrl: string
  /** The admins to mail; read per event. None is a thrown error (the center falls back). */
  to: () => readonly string[]
  /** The app's mailer. Must reject when the mail did not go. */
  send: (mail: WaitlistEmail & { to: string }) => Promise<void>
  /**
   * Durable dedup: whether this event id was already handled. Default is the last 500 event
   * ids in this process's memory, which a restart forgets (a rare duplicate mail is accepted).
   */
  seen?: (eventId: string) => Promise<boolean>
  /** With `seen`: called after every admin was mailed, to record the id. */
  remember?: (eventId: string) => Promise<void>
  log?: (message: string, error?: unknown) => void
}

const SEEN_MAX = 500

/**
 * The admin's sign-up alerts for an app the center has opted in (`signupMail`): spread the result
 * into `webhookRoute({ handlers: { ...signupAlertHandlers(options), … } })`.
 *
 * - `waitlist.joined` mails each admin one `signupAlertEmail`; `waitlist.digest` one
 *   `signupDigestEmail` (counts only).
 * - It throws, so the route answers 500 without `token-handled` and the center retries (and
 *   after three failures mails the admin itself), when `to()` is empty or any send rejects.
 *   A retry after a partial failure mails the admins that already got it again.
 * - A repeat of an event id already handled sends nothing and answers as handled: the id is
 *   remembered only after every admin was mailed.
 */
export const signupAlertHandlers = (
  options: SignupAlertOptions,
): {
  "waitlist.joined": NonNullable<WebhookHandlers["waitlist.joined"]>
  "waitlist.digest": NonNullable<WebhookHandlers["waitlist.digest"]>
} => {
  const log = options.log ?? (() => undefined)
  const handled = new Set<string>()
  const already = async (id: string): Promise<boolean> =>
    options.seen ? options.seen(id) : handled.has(id)
  const remember = async (id: string): Promise<void> => {
    if (options.seen) {
      await options.remember?.(id)
      return
    }
    handled.delete(id)
    handled.add(id)
    while (handled.size > SEEN_MAX) {
      const oldest = handled.values().next().value
      if (oldest === undefined) break
      handled.delete(oldest)
    }
  }

  const alert = async (id: string, mail: WaitlistEmail): Promise<void> => {
    if (await already(id)) return
    const admins = [
      ...new Set(
        options
          .to()
          .map((a) => a.trim())
          .filter(Boolean),
      ),
    ]
    if (admins.length === 0)
      throw new Error(`No admin address is set for ${options.appName}.`)
    const results = await Promise.allSettled(
      admins.map((to) => options.send({ ...mail, to })),
    )
    const failed = results.flatMap((r, i) =>
      r.status === "rejected" ? [{ to: admins[i]!, reason: r.reason }] : [],
    )
    if (failed.length > 0) {
      for (const f of failed)
        log(`The sign-up alert to ${f.to} was not sent.`, f.reason)
      throw new Error(
        `The sign-up alert was not sent to ${failed.length} of ${admins.length} admin address(es).`,
      )
    }
    await remember(id)
  }

  const copy = { appName: options.appName, siteUrl: options.siteUrl }
  return {
    "waitlist.joined": (event) =>
      alert(
        event.id,
        signupAlertEmail({
          ...copy,
          entry: event.data.entry,
          waiting: event.data.waiting,
          reviewUrl: event.data.reviewUrl,
          test: event.data.test === true,
        }),
      ),
    "waitlist.digest": (event) =>
      alert(
        event.id,
        signupDigestEmail({
          ...copy,
          count: event.data.count,
          waitingNew: event.data.waitingNew,
          admittedNew: event.data.admittedNew,
          waiting: event.data.waiting,
          reviewUrl: event.data.reviewUrl,
        }),
      ),
  }
}
