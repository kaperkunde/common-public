import { describe, expect, it, vi } from "vitest"
import type { GrantReceivedEvent, WaitlistEntry } from "@kaperkunde/tokens"
import { renderEmail, type EmailTheme } from "@kaperkunde/mail"

import { bonusText, waitingListEmail, welcomeEmail } from "./emails"
import { bonusMicros, decisionOf } from "./index"
import {
  bonusAnnouncedByWelcome,
  createWaitlist,
  shouldCheck,
  type Settle,
  type WaitlistCenter,
} from "./server"

const entry = (patch: Partial<WaitlistEntry> = {}): WaitlistEntry => ({
  id: "wl_1",
  email: "a@example.com",
  emailVerified: true,
  externalId: "u1",
  walletUserId: null,
  displayName: null,
  source: "signup",
  details: {},
  status: "waiting",
  via: null,
  joinedAt: "2026-12-01T00:00:00.000Z",
  decidedAt: null,
  bonus: [],
  inviteCodeId: null,
  ...patch,
})

describe("decisionOf", () => {
  it("reads an entry as a decision", () => {
    expect(decisionOf(null)).toEqual({
      admitted: false,
      status: "unreported",
      entry: null,
    })
    const waiting = entry()
    expect(decisionOf(waiting)).toEqual({
      admitted: false,
      status: "waiting",
      entry: waiting,
    })
    const rejected = entry({ status: "rejected" })
    expect(decisionOf(rejected).admitted).toBe(false)
    const accepted = entry({ status: "accepted", via: "invite" })
    expect(decisionOf(accepted)).toEqual({
      admitted: true,
      via: "invite",
      entry: accepted,
    })
    expect(decisionOf(entry({ status: "accepted" }))).toMatchObject({
      admitted: true,
      via: "admin",
    })
  })

  it("adds up the bonus", () => {
    expect(
      bonusMicros([
        { provider: "anthropic", micros: 3, expiresAt: null, grantId: null },
        { provider: "openai", micros: 4, expiresAt: null, grantId: null },
      ]),
    ).toBe(7)
    expect(bonusMicros([])).toBe(0)
  })
})

const theme: EmailTheme = {
  name: "Lore Spawner",
  siteUrl: "https://lorespawner.com",
  colors: {
    page: "#000",
    card: "#111",
    border: "#222",
    heading: "#fff",
    text: "#eee",
    muted: "#999",
    primary: "#f80",
    onPrimary: "#000",
  },
}

describe("emails", () => {
  const copy = {
    appName: "Lore Spawner",
    siteUrl: "https://lorespawner.com",
    name: "Ash",
  }

  it("builds the waiting-list mail", () => {
    const mail = waitingListEmail(copy)
    expect(mail.subject).toBe("You're on the Lore Spawner waiting list")
    expect(mail.heading).toBe("You're on the waiting list")
    expect(mail.reason).toBe(
      "You're receiving this because this address joined the Lore Spawner waiting list.",
    )
    expect(mail.paragraphs[0]).toBe("Hi Ash,")
    expect(mail.cta).toBeUndefined()
    expect(() => renderEmail(mail, theme)).not.toThrow()
  })

  it("lets the app replace the next paragraph and add a button", () => {
    const mail = waitingListEmail({
      ...copy,
      name: null,
      next: "We'll write when the download is ready.",
      cta: { text: "Download PCP", url: "https://pcp.gg/download" },
    })
    expect(mail.paragraphs).toContain("We'll write when the download is ready.")
    expect(mail.paragraphs[0]).not.toMatch(/^Hi /)
    expect(mail.cta).toEqual({
      text: "Download PCP",
      url: "https://pcp.gg/download",
    })
  })

  it("builds the welcome mail with the bonus and the code as bold runs", () => {
    const mail = welcomeEmail({
      ...copy,
      startUrl: "https://lorespawner.com",
      bonusText: "5,000,000 lore tokens",
      code: "ABCD-1234",
      extra: ["Say hello."],
    })
    expect(mail.subject).toBe("You're in: welcome to Lore Spawner")
    expect(mail.heading).toBe("Welcome to Lore Spawner")
    expect(mail.cta).toEqual({
      text: "Open Lore Spawner",
      url: "https://lorespawner.com",
    })
    expect(mail.reason).toContain("let in from the Lore Spawner waiting list")
    expect(mail.paragraphs).toContainEqual([
      "To get you started we've added ",
      { strong: "5,000,000 lore tokens" },
      " to your account.",
    ])
    expect(mail.paragraphs).toContainEqual([
      "Your invite code: ",
      { strong: "ABCD-1234" },
    ])
    expect(mail.paragraphs).toContain("Say hello.")
    const rendered = renderEmail(mail, theme)
    expect(rendered.text).toContain("ABCD-1234")
  })

  it("leaves the bonus line out at zero and takes a start label", () => {
    const mail = welcomeEmail({
      ...copy,
      startUrl: "https://x.test",
      startLabel: "Create your account",
      bonusText: null,
    })
    expect(JSON.stringify(mail.paragraphs)).not.toContain("get you started")
    expect(mail.cta?.text).toBe("Create your account")
  })

  it("words the bonus in the app's unit", () => {
    const row = (micros: number) => ({
      provider: "anthropic" as const,
      micros,
      expiresAt: null,
      grantId: null,
    })
    const lore = {
      one: "lore token",
      many: "lore tokens",
      perDollar: 1_000_000,
    }
    expect(bonusText([row(5_000_000)], lore)).toBe("5,000,000 lore tokens")
    expect(bonusText([row(1_000_000)], { ...lore, perDollar: 100 })).toBe(
      "100 lore tokens",
    )
    expect(bonusText([row(1)], lore)).toBe("1 lore token")
    expect(bonusText([], lore)).toBeNull()
    expect(bonusText([row(0)], lore)).toBeNull()
  })
})

const fakeCenter = (patch: Partial<WaitlistCenter> = {}): WaitlistCenter => ({
  joinWaitlist: vi.fn(async () => ({ entry: entry(), created: true })),
  findWaitlistEntry: vi.fn(async () => entry()),
  importWaitlist: vi.fn(async (r) => ({
    created: r.entries.length,
    updated: 0,
    entries: [],
  })),
  deleteWaitlistEntry: vi.fn(async () => undefined),
  checkInvite: vi.fn(async () => ({
    ok: false as const,
    reason: "unknown" as const,
  })),
  importInvites: vi.fn(async (r) => ({
    campaigns: 0,
    created: r.codes?.length ?? 0,
    joined: 0,
    updated: 0,
    redemptions: 0,
    referrals: r.referrals?.length ?? 0,
    allowances: r.allowances?.length ?? 0,
    refused: [],
  })),
  referralProgram: vi.fn(async () => null),
  referralLinks: vi.fn(async () => ({ links: [], allowance: null })),
  referralLink: vi.fn(async () => {
    throw new Error("not used")
  }),
  setReferralLinkActive: vi.fn(async () => ({ changed: 0 })),
  recordReferral: vi.fn(async () => {
    throw new Error("not used")
  }),
  qualifyReferrals: vi.fn(async () => ({ referrals: [] })),
  listReferrals: vi.fn(async () => ({ referrals: [], next: null })),
  referralStats: vi.fn(async () => ({ joined: 0, qualified: 0, credited: 0 })),
  forgetReferrals: vi.fn(async () => ({ links: 0, received: 0, made: 0 })),
  ...patch,
})

const make = (
  center: WaitlistCenter | null,
  extra: Partial<Parameters<typeof createWaitlist>[0]> = {},
) => {
  const sendWaitingEmail = vi.fn(async () => undefined)
  const log = vi.fn()
  const waitlist = createWaitlist({
    center: () => center,
    whenUnconfigured: "hold",
    sendWaitingEmail,
    log,
    ...extra,
  })
  return { waitlist, sendWaitingEmail, log }
}

describe("join", () => {
  it("mails once, when the center created a waiting entry", async () => {
    const center = fakeCenter()
    const { waitlist, sendWaitingEmail } = make(center)
    const decision = await waitlist.join({ email: "a@example.com" })
    expect(decision).toMatchObject({ admitted: false, status: "waiting" })
    expect(sendWaitingEmail).toHaveBeenCalledTimes(1)

    ;(center.joinWaitlist as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      entry: entry(),
      created: false,
    })
    await waitlist.join({ email: "a@example.com" })
    expect(sendWaitingEmail).toHaveBeenCalledTimes(1)
  })

  it("does not mail an applicant who was let in at once", async () => {
    const center = fakeCenter({
      joinWaitlist: vi.fn(async () => ({
        entry: entry({ status: "accepted", via: "open" }),
        created: true,
      })),
    })
    const { waitlist, sendWaitingEmail } = make(center)
    expect(await waitlist.join({ email: "a@example.com" })).toMatchObject({
      admitted: true,
      via: "open",
    })
    expect(sendWaitingEmail).not.toHaveBeenCalled()
  })

  it("holds as unreported when the center fails or is slow, and does not mail", async () => {
    const failing = make(
      fakeCenter({
        joinWaitlist: vi.fn(async () => {
          throw new Error("down")
        }),
      }),
    )
    expect(await failing.waitlist.join({ email: "a@b.c" })).toEqual({
      admitted: false,
      status: "unreported",
      entry: null,
    })
    expect(failing.sendWaitingEmail).not.toHaveBeenCalled()
    expect(failing.log).toHaveBeenCalled()

    const slow = make(
      fakeCenter({ joinWaitlist: () => new Promise(() => undefined) }),
      { timeoutMs: 20 },
    )
    expect(await slow.waitlist.join({ email: "a@b.c" })).toMatchObject({
      status: "unreported",
    })
    expect(slow.sendWaitingEmail).not.toHaveBeenCalled()
  })

  it("never fails on a mail that will not send", async () => {
    const { waitlist, log } = make(fakeCenter(), {
      sendWaitingEmail: async () => {
        throw new Error("smtp")
      },
    })
    expect(await waitlist.join({ email: "a@b.c" })).toMatchObject({
      status: "waiting",
    })
    expect(log).toHaveBeenCalled()
  })

  it("answers an unconfigured center by admitting or holding", async () => {
    const hold = make(null)
    expect(await hold.waitlist.join({ email: "a@b.c" })).toMatchObject({
      admitted: false,
      status: "unreported",
    })
    const admit = make(null, { whenUnconfigured: "admit" })
    expect(await admit.waitlist.join({ email: "a@b.c" })).toMatchObject({
      admitted: true,
      entry: null,
    })
    expect(admit.sendWaitingEmail).not.toHaveBeenCalled()
  })
})

describe("admitted and check", () => {
  it("reports a bypass with its way in, never mails, never throws", async () => {
    const center = fakeCenter()
    const { waitlist, sendWaitingEmail } = make(center)
    await waitlist.admitted({ email: "a@b.c", via: "invite", externalId: "u1" })
    expect(center.joinWaitlist).toHaveBeenCalledWith({
      email: "a@b.c",
      externalId: "u1",
      admitted: { via: "invite" },
    })
    expect(sendWaitingEmail).not.toHaveBeenCalled()
    const down = make(
      fakeCenter({
        joinWaitlist: vi.fn(async () => {
          throw new Error("down")
        }),
      }),
    )
    await expect(
      down.waitlist.admitted({ email: "a@b.c", via: "friend" }),
    ).resolves.toBeUndefined()
    await expect(
      make(null).waitlist.admitted({ email: "a@b.c", via: "friend" }),
    ).resolves.toBeUndefined()
  })

  it("self-heals: a decision, or null when the center did not answer", async () => {
    const ok = make(
      fakeCenter({
        findWaitlistEntry: vi.fn(async () =>
          entry({ status: "accepted", via: "admin" }),
        ),
      }),
    )
    expect(await ok.waitlist.check({ externalId: "u1" })).toMatchObject({
      admitted: true,
      via: "admin",
    })
    const none = make(fakeCenter({ findWaitlistEntry: async () => null }))
    expect(await none.waitlist.check({ email: "x@y.z" })).toMatchObject({
      status: "unreported",
    })
    const down = make(
      fakeCenter({
        findWaitlistEntry: async () => {
          throw new Error("down")
        },
      }),
    )
    expect(await down.waitlist.check({ externalId: "u1" })).toBeNull()
    expect(await make(null).waitlist.check({ externalId: "u1" })).toBeNull()
  })
})

const hooks = (who: { to: string } | null = { to: "a@example.com" }) => {
  const settle: Settle = {
    admit: vi.fn(async () => who),
    sendWelcome: vi.fn(async () => undefined),
    markWelcomed: vi.fn(async () => undefined),
  }
  return settle
}

describe("settle", () => {
  const accepted = entry({ status: "accepted", via: "admin" })

  it("does nothing when nobody is owed a welcome", async () => {
    const h = hooks(null)
    expect(await make(null).waitlist.settle(accepted, h)).toBe("nothing")
    expect(h.sendWelcome).not.toHaveBeenCalled()
    expect(h.markWelcomed).not.toHaveBeenCalled()
  })

  it("welcomes, then marks", async () => {
    const h = hooks()
    expect(await make(null).waitlist.settle(accepted, h)).toBe("welcomed")
    expect(h.sendWelcome).toHaveBeenCalledWith(accepted, {
      to: "a@example.com",
    })
    expect(h.markWelcomed).toHaveBeenCalledTimes(1)
  })

  it("rethrows a failed welcome mail and does not mark", async () => {
    const h = hooks()
    ;(h.sendWelcome as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error("smtp"),
    )
    await expect(make(null).waitlist.settle(accepted, h)).rejects.toThrow(
      "smtp",
    )
    expect(h.markWelcomed).not.toHaveBeenCalled()
  })

  it("marks a way in other than the admin's without a welcome mail", async () => {
    const h = hooks()
    const open = entry({ status: "accepted", via: "open" })
    expect(await make(null).waitlist.settle(open, h)).toBe("nothing")
    expect(h.sendWelcome).not.toHaveBeenCalled()
    expect(h.markWelcomed).toHaveBeenCalledTimes(1)
  })

  it("handles waitlist.accepted through acceptedHandler", async () => {
    const h = hooks()
    const handler = make(null).waitlist.acceptedHandler(h)
    await handler({
      id: "evt_1",
      type: "waitlist.accepted",
      createdAt: "2026-12-01T00:00:00.000Z",
      appId: "app_1",
      livemode: false,
      data: { userId: "u1", entry: accepted, bonus: [] },
    })
    expect(h.sendWelcome).toHaveBeenCalledTimes(1)
  })
})

describe("importAll", () => {
  it("sends batches of 500 and adds up", async () => {
    const center = fakeCenter()
    const { waitlist } = make(center)
    const rows = Array.from({ length: 1203 }, (_, i) => ({
      email: `p${i}@example.com`,
    }))
    expect(await waitlist.importAll(rows)).toEqual({
      created: 1203,
      updated: 0,
    })
    const sizes = (
      center.importWaitlist as ReturnType<typeof vi.fn>
    ).mock.calls.map(([r]) => r.entries.length)
    expect(sizes).toEqual([500, 500, 203])
  })

  it("needs a center", async () => {
    await expect(make(null).waitlist.importAll([])).rejects.toThrow()
  })
})

describe("shouldCheck", () => {
  it("lets one check through per window and key", () => {
    expect(shouldCheck("k1", 1000, 0)).toBe(true)
    expect(shouldCheck("k1", 1000, 999)).toBe(false)
    expect(shouldCheck("k2", 1000, 999)).toBe(true)
    expect(shouldCheck("k1", 1000, 1000)).toBe(true)
  })
})

describe("bonusAnnouncedByWelcome", () => {
  const grant = (waitlist?: { welcomeMail: boolean }) =>
    ({
      data: waitlist
        ? { waitlist: { entryId: "wl_1", via: "admin", ...waitlist } }
        : {},
    }) as unknown as GrantReceivedEvent
  it("is true only for a bonus the welcome mail names", () => {
    expect(bonusAnnouncedByWelcome(grant({ welcomeMail: true }))).toBe(true)
    expect(bonusAnnouncedByWelcome(grant({ welcomeMail: false }))).toBe(false)
    expect(bonusAnnouncedByWelcome(grant())).toBe(false)
  })
})

describe("forget", () => {
  it("deletes by externalId or entry id, and never throws", async () => {
    const center = fakeCenter()
    const { waitlist } = make(center)
    expect(await waitlist.forget({ externalId: "u1" })).toBe("deleted")
    expect(await waitlist.forget({ entryId: "wl_1" })).toBe("deleted")
    expect(center.deleteWaitlistEntry).toHaveBeenNthCalledWith(1, {
      externalId: "u1",
    })
    expect(center.deleteWaitlistEntry).toHaveBeenNthCalledWith(2, {
      entryId: "wl_1",
    })
  })

  it("treats a 404 and an unconfigured center as done", async () => {
    const gone = make(
      fakeCenter({
        deleteWaitlistEntry: async () => {
          throw Object.assign(new Error("No such waiting-list entry."), {
            status: 404,
          })
        },
      }),
    )
    expect(await gone.waitlist.forget({ externalId: "u1" })).toBe("absent")
    expect(gone.log).not.toHaveBeenCalled()
    expect(await make(null).waitlist.forget({ externalId: "u1" })).toBe(
      "absent",
    )
  })

  it("says unreachable, and logs, when the center fails or is slow", async () => {
    const down = make(
      fakeCenter({
        deleteWaitlistEntry: async () => {
          throw Object.assign(new Error("down"), { status: 503 })
        },
      }),
    )
    expect(await down.waitlist.forget({ externalId: "u1" })).toBe("unreachable")
    expect(down.log).toHaveBeenCalled()
    const slow = make(
      fakeCenter({ deleteWaitlistEntry: () => new Promise(() => undefined) }),
      { timeoutMs: 20 },
    )
    expect(await slow.waitlist.forget({ externalId: "u1" })).toBe("unreachable")
  })
})
