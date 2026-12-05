import { renderEmail, type EmailTheme } from "@kaperkunde/mail"
import { TokenCenterError, type WaitlistEntry } from "@kaperkunde/tokens"
import { signWebhook, webhookRoute } from "@kaperkunde/tokens/server"
import { afterEach, describe, expect, it, vi } from "vitest"

import { inviteEmail } from "./emails"
import {
  INVITE_PARAM,
  UNCHECKED_TEXT,
  canonicalCode,
  displayCode,
  inviteFromSearch,
  inviteRefusalText,
  isCodeShape,
} from "./index"
import { createWaitlist, referralRoutes, type WaitlistCenter } from "./server"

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

const unused = () => {
  throw new Error("not used")
}

const center = (patch: Partial<WaitlistCenter> = {}): WaitlistCenter => ({
  joinWaitlist: vi.fn(async () => ({ entry: entry(), created: true })),
  findWaitlistEntry: vi.fn(async () => null),
  importWaitlist: vi.fn(unused),
  deleteWaitlistEntry: vi.fn(unused),
  checkInvite: vi.fn(async () => ({
    ok: false as const,
    reason: "unknown" as const,
  })),
  importInvites: vi.fn(async (r) => ({
    campaigns: 1,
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
  referralLink: vi.fn(unused),
  setReferralLinkActive: vi.fn(async () => ({ changed: 2 })),
  recordReferral: vi.fn(unused),
  qualifyReferrals: vi.fn(async () => ({ referrals: [] })),
  listReferrals: vi.fn(async () => ({ referrals: [], next: null })),
  referralStats: vi.fn(async () => ({ joined: 1, qualified: 0, credited: 0 })),
  forgetReferrals: vi.fn(async () => ({ links: 0, received: 0, made: 0 })),
  ...patch,
})

const make = (c: WaitlistCenter | null) => {
  const log = vi.fn()
  const waitlist = createWaitlist({
    center: () => c,
    whenUnconfigured: "hold",
    sendWaitingEmail: async () => undefined,
    log,
  })
  return { waitlist, log }
}

describe("code words", () => {
  it("reads one code however it is written", () => {
    expect(INVITE_PARAM).toBe("invite")
    expect(canonicalCode(" ab3-def 456 ")).toBe("AB3DEF456")
    expect(displayCode("abcd2345wxyz")).toBe("ABCD-2345-WXYZ")
    expect(displayCode("STRAWHATS")).toBe("STRAWHATS")
    expect(isCodeShape("ab3-DEF")).toBe(true)
    expect(isCodeShape("ab")).toBe(false)
    expect(isCodeShape("----")).toBe(false)
    expect(isCodeShape("A".repeat(65))).toBe(false)
    expect(isCodeShape('"><script>')).toBe(false)
    expect(isCodeShape(null)).toBe(false)
  })

  it("takes a code from a link's search, or nothing", () => {
    expect(inviteFromSearch(" abcd2345 ")).toBe("ABCD2345")
    expect(inviteFromSearch("abcd-2345-wxyz")).toBe("ABCD2345WXYZ")
    expect(inviteFromSearch(null)).toBe("")
    expect(inviteFromSearch("")).toBe("")
    expect(inviteFromSearch('"><script>')).toBe("")
    expect(inviteFromSearch("A".repeat(40))).not.toBe("A".repeat(65))
  })

  it("has one set of words for refusals", () => {
    for (const reason of [
      "unknown",
      "expired",
      "used_up",
      "withdrawn",
    ] as const)
      expect(inviteRefusalText(reason)).toBe(
        "That invite code doesn't work: it is unknown, used up, expired or withdrawn.",
      )
    expect(inviteRefusalText("other_address")).toBe(
      "That invite was sent to another address. Sign up with that one.",
    )
    expect(inviteRefusalText("own_code")).toBe("That's your own invite.")
    expect(inviteRefusalText("no_allowance", { appName: "Study Guild" })).toBe(
      "Study Guild has no invites left.",
    )
    expect(inviteRefusalText("no_allowance")).toBe(
      "That person has no invites left.",
    )
    expect(UNCHECKED_TEXT).toBe(
      "We could not check that code just now. Please try again.",
    )
  })
})

describe("inviteEmail", () => {
  const theme: EmailTheme = {
    name: "pcp.gg",
    siteUrl: "https://pcp.gg",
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

  it("says who invited, the code, the way in and when it ends", async () => {
    const mail = inviteEmail({
      appName: "pcp.gg",
      siteUrl: "https://pcp.gg",
      code: "ABCD-2345-WXYZ",
      url: "https://pcp.gg/signup?invite=ABCD2345WXYZ",
      expiresAt: "2027-01-31T00:00:00.000Z",
    })
    expect(mail.subject).toBe("Your pcp.gg invite")
    expect(mail.heading).toBe("You're invited")
    expect(mail.cta).toEqual({
      text: "Create your account",
      url: "https://pcp.gg/signup?invite=ABCD2345WXYZ",
    })
    expect(mail.reason).toBe(
      "You're receiving this because the pcp.gg team invited this address.",
    )
    const rendered = JSON.stringify(mail.paragraphs)
    expect(rendered).toContain("ABCD-2345-WXYZ")
    expect(rendered).toContain("2027-01-31")
    const html = renderEmail(mail, theme).html
    expect(html).toContain("ABCD-2345-WXYZ")
    expect(html).toContain("Create your account")
  })

  it("takes its own intro and greets by name", () => {
    const mail = inviteEmail({
      appName: "AJ",
      siteUrl: "https://aj.example",
      name: "Ann",
      code: "X",
      url: "https://aj.example/sign-up?invite=X",
      intro: "Come DJ with us.",
    })
    expect(mail.paragraphs[0]).toBe("Hi Ann,")
    expect(mail.paragraphs[1]).toBe("Come DJ with us.")
  })
})

describe("join with an invite", () => {
  it("passes the code and answers what it did", async () => {
    const c = center({
      joinWaitlist: vi.fn(async () => ({
        entry: entry({ status: "accepted", via: "invite" }),
        created: true,
        invite: {
          status: "used" as const,
          codeId: "ic_1",
          campaignId: "cp_1",
          kind: "code" as const,
          redemptionId: "rd_1",
        },
      })),
    })
    const decision = await make(c).waitlist.join({
      email: "a@example.com",
      invite: "STRAWHATS",
    })
    expect(decision).toMatchObject({
      admitted: true,
      via: "invite",
      invite: { status: "used", redemptionId: "rd_1" },
    })
    expect(c.joinWaitlist).toHaveBeenCalledWith({
      email: "a@example.com",
      invite: "STRAWHATS",
    })
  })

  it("sends no `invite` for an empty one and answers none", async () => {
    const c = center()
    const decision = await make(c).waitlist.join({
      email: "a@example.com",
      invite: "",
    })
    expect(decision).not.toHaveProperty("invite")
    expect(c.joinWaitlist).toHaveBeenCalledWith({ email: "a@example.com" })
  })

  it("never fails the join for a refused code, and holds", async () => {
    const decision = await make(
      center({
        joinWaitlist: vi.fn(async () => ({
          entry: entry(),
          created: false,
          invite: { status: "refused" as const, reason: "used_up" as const },
        })),
      }),
    ).waitlist.join({ email: "a@example.com", invite: "X123" })
    expect(decision).toMatchObject({
      admitted: false,
      status: "waiting",
      invite: { status: "refused", reason: "used_up" },
    })
  })

  it("is unchecked, never ok, when the center does not answer or is not there", async () => {
    const down = await make(
      center({
        joinWaitlist: vi.fn(async () => {
          throw new Error("down")
        }),
      }),
    ).waitlist.join({ email: "a@example.com", invite: "X123" })
    expect(down).toEqual({
      admitted: false,
      status: "unreported",
      entry: null,
      invite: { status: "unchecked" },
    })
    const none = await make(null).waitlist.join({
      email: "a@example.com",
      invite: "X123",
    })
    expect(none.invite).toEqual({ status: "unchecked" })
    expect(none.admitted).toBe(false)
  })

  it("checks a code without taking a use, and answers null when it cannot", async () => {
    const ok = {
      ok: true as const,
      kind: "code" as const,
      personal: false,
      expiresAt: null,
      ownerId: null,
      scope: null,
      label: null,
    }
    const c = center({ checkInvite: vi.fn(async () => ok) })
    expect(await make(c).waitlist.checkInvite("X123", "a@b.c")).toEqual(ok)
    expect(c.checkInvite).toHaveBeenCalledWith("X123", "a@b.c")
    expect(await make(null).waitlist.checkInvite("X123")).toBeNull()
    const { waitlist, log } = make(
      center({
        checkInvite: vi.fn(async () => {
          throw new Error("down")
        }),
      }),
    )
    expect(await waitlist.checkInvite("X123")).toBeNull()
    expect(log).toHaveBeenCalled()
  })
})

describe("referrals", () => {
  afterEach(() => vi.useRealTimers())

  it("keeps the program five minutes", async () => {
    vi.useFakeTimers()
    const program = {
      campaignId: "cp_r",
      name: "Referrals",
      allowance: 3,
      admits: true,
      qualifyOn: "join" as const,
      creditCapPerMonth: null,
      bonus: { referrer: [], referred: [] },
    }
    const c = center({ referralProgram: vi.fn(async () => program) })
    const { waitlist } = make(c)
    expect(await waitlist.referrals.program()).toEqual(program)
    expect(await waitlist.referrals.program()).toEqual(program)
    expect(c.referralProgram).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(5 * 60 * 1000 + 1)
    await waitlist.referrals.program()
    expect(c.referralProgram).toHaveBeenCalledTimes(2)
  })

  it("throws center_unavailable with no center, and forgets without throwing", async () => {
    const { waitlist } = make(null)
    await expect(
      waitlist.referrals.link({ userId: "u" }),
    ).rejects.toMatchObject({
      code: "center_unavailable",
    })
    expect(await waitlist.referrals.forget("u")).toBe("absent")
  })

  it("forgets by id: deleted, absent on 404, unreachable otherwise, the id only in the log", async () => {
    expect(await make(center()).waitlist.referrals.forget("u1")).toBe("deleted")
    expect(
      await make(
        center({
          forgetReferrals: vi.fn(async () => {
            throw new TokenCenterError(
              { code: "not_found", message: "No." },
              404,
            )
          }),
        }),
      ).waitlist.referrals.forget("u1"),
    ).toBe("absent")
    const { waitlist, log } = make(
      center({
        forgetReferrals: vi.fn(async () => {
          throw new Error("secret@example.com down")
        }),
      }),
    )
    expect(await waitlist.referrals.forget("u1")).toBe("unreachable")
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret@example.com")
  })

  it("delegates links, personal codes, activity, record, qualify, stats and list", async () => {
    const response = {
      link: {
        codeId: "ic_1",
        code: "AAAA-BBBB-CCCC",
        url: null,
        scope: "g1",
        label: null,
        personal: false,
        email: null,
        active: true,
        expiresAt: null,
        createdAt: "2026-12-01T00:00:00.000Z",
      },
      allowance: { campaignId: "cp_r", allowance: null, used: 0, left: null },
    }
    const c = center({ referralLink: vi.fn(async () => response) })
    const { waitlist } = make(c)
    expect(await waitlist.referrals.link({ userId: "u", scope: "g1" })).toBe(
      response,
    )
    await waitlist.referrals.personalCode({ userId: "u", email: "a@b.c" })
    expect(c.referralLink).toHaveBeenLastCalledWith({
      userId: "u",
      email: "a@b.c",
    })
    expect(
      await waitlist.referrals.setActive({ userId: "u", active: false }),
    ).toBe(2)
    await waitlist.referrals.qualify({ referredId: "f", scopes: ["g1"] })
    expect(c.qualifyReferrals).toHaveBeenCalledWith({
      referredId: "f",
      scopes: ["g1"],
    })
    expect(
      await waitlist.referrals.stats({ userId: "u", scope: "g1" }),
    ).toEqual({ joined: 1, qualified: 0, credited: 0 })
    expect(c.referralStats).toHaveBeenCalledWith("u", "g1")
    await waitlist.referrals.list({ referrerId: "u" })
    expect(c.listReferrals).toHaveBeenCalledWith({ referrerId: "u" })
    await waitlist.referrals.links("u", "g1")
    expect(c.referralLinks).toHaveBeenCalledWith("u", "g1")
  })

  it("answers a center that is too slow as center_unavailable", async () => {
    const { waitlist } = (() => {
      const w = createWaitlist({
        center: () =>
          center({
            referralStats: vi.fn(() => new Promise<never>(() => undefined)),
          }),
        whenUnconfigured: "hold",
        sendWaitingEmail: async () => undefined,
        timeoutMs: 10,
      })
      return { waitlist: w }
    })()
    await expect(
      waitlist.referrals.stats({ userId: "u" }),
    ).rejects.toMatchObject({ code: "center_unavailable" })
  })
})

describe("importInvites", () => {
  it("sends codes, then referrals, then allowances, 500 a call, and adds the answers", async () => {
    const c = center()
    const codes = Array.from({ length: 1001 }, (_, i) => ({
      code: `CODE${i}XX`,
      maxUses: 1,
      uses: 0,
    }))
    const total = await make(c).waitlist.importInvites({
      codes,
      referrals: [
        {
          referrerId: "a",
          referredId: "b",
          via: "link",
          joinedAt: "2026-01-01",
        },
      ],
      allowances: [{ userId: "a", allowance: null }],
    })
    const calls = (c.importInvites as ReturnType<typeof vi.fn>).mock.calls
    expect(calls.map(([r]) => Object.keys(r)[0])).toEqual([
      "codes",
      "codes",
      "codes",
      "referrals",
      "allowances",
    ])
    expect(calls[0]![0].codes).toHaveLength(500)
    expect(calls[2]![0].codes).toHaveLength(1)
    expect(total).toMatchObject({
      created: 1001,
      referrals: 1,
      allowances: 1,
      campaigns: 5,
      refused: [],
    })
  })
})

describe("webhook handlers", () => {
  it("hands the two events to the app through webhookRoute", async () => {
    const { waitlist } = make(center())
    const qualified = vi.fn()
    const sent = vi.fn()
    const route = webhookRoute({
      secret: "whsec_t",
      handlers: {
        "referral.qualified": waitlist.referralQualifiedHandler(qualified),
        "invite.send": waitlist.inviteSendHandler(sent),
      },
    })
    const post = async (type: string, data: unknown) => {
      const body = JSON.stringify({
        id: `evt_${type}`,
        type,
        createdAt: "2026-12-01T00:00:00.000Z",
        appId: "app_1",
        livemode: false,
        data,
      })
      return route(
        new Request("https://app.test/hook", {
          method: "POST",
          body,
          headers: { "token-signature": signWebhook(body, "whsec_t") },
        }),
      )
    }
    expect((await post("referral.qualified", { credited: true })).status).toBe(
      200,
    )
    expect((await post("invite.send", { email: "a@b.c" })).status).toBe(200)
    expect(qualified).toHaveBeenCalledTimes(1)
    expect(qualified.mock.calls[0]![0].data).toEqual({ credited: true })
    expect(sent.mock.calls[0]![0].data).toEqual({ email: "a@b.c" })
  })
})

describe("referralRoutes", () => {
  const response = {
    link: {
      codeId: "ic_1",
      code: "AAAA-BBBB-CCCC",
      url: null,
      scope: "g1",
      label: "Guild",
      personal: false,
      email: null,
      active: true,
      expiresAt: null,
      createdAt: "2026-12-01T00:00:00.000Z",
    },
    allowance: { campaignId: "cp_r", allowance: 5, used: 1, left: 4 },
  }
  const mount = (
    userOf: Parameters<typeof referralRoutes>[0]["userOf"] = () => ({
      id: "u1",
    }),
    patch: Partial<WaitlistCenter> = {},
  ) => {
    const c = center({ referralLink: vi.fn(async () => response), ...patch })
    return {
      c,
      handler: referralRoutes({ userOf, waitlist: make(c).waitlist }),
    }
  }
  const call = (
    handler: ReturnType<typeof referralRoutes>,
    method: string,
    path: string,
    body?: unknown,
  ) =>
    handler(
      new Request(`https://app.test${path}`, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    )

  it("lists the signed-in user's links with allowance and stats", async () => {
    const { handler, c } = mount()
    const res = await call(handler, "GET", "/api/referrals/links?scope=g1")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      links: [],
      allowance: null,
      stats: { joined: 1, qualified: 0, credited: 0 },
    })
    expect(c.referralLinks).toHaveBeenCalledWith("u1", "g1")
  })

  it("makes a link or a personal code for the user the session names, never one from the body", async () => {
    const { handler, c } = mount()
    const made = await call(handler, "POST", "/api/referrals/links", {
      userId: "someone-else",
      scope: "g1",
      label: "Guild",
    })
    expect(await made.json()).toEqual(response)
    expect(c.referralLink).toHaveBeenLastCalledWith({
      userId: "u1",
      scope: "g1",
      label: "Guild",
    })
    await call(handler, "POST", "/api/referrals/links", { email: "a@b.c" })
    expect(c.referralLink).toHaveBeenLastCalledWith({
      userId: "u1",
      email: "a@b.c",
      scope: null,
      label: null,
    })
  })

  it("refuses: signed out, the app's own refusal, bad input, wrong path or method", async () => {
    expect(
      (await call(mount(() => null).handler, "GET", "/api/referrals/links"))
        .status,
    ).toBe(401)
    const held = mount(() => new Response("held", { status: 403 }))
    const refused = await call(held.handler, "GET", "/api/referrals/links")
    expect(refused.status).toBe(403)
    expect(held.c.referralLinks).not.toHaveBeenCalled()
    const { handler } = mount()
    expect(
      (await call(handler, "POST", "/api/referrals/links", { email: "nope" }))
        .status,
    ).toBe(400)
    expect(
      (await call(handler, "POST", "/api/referrals/links", { scope: 5 }))
        .status,
    ).toBe(400)
    expect((await call(handler, "DELETE", "/api/referrals/links")).status).toBe(
      405,
    )
    expect((await call(handler, "GET", "/api/referrals/other")).status).toBe(
      404,
    )
    const bad = await handler(
      new Request("https://app.test/api/referrals/links", {
        method: "POST",
        body: "{not json",
      }),
    )
    expect(bad.status).toBe(400)
  })

  it("passes the center's refusal on with its status", async () => {
    const { handler } = mount(undefined, {
      referralLink: vi.fn(async () => {
        throw new TokenCenterError(
          { code: "conflict", message: "No invites left." },
          409,
        )
      }),
    })
    const res = await call(handler, "POST", "/api/referrals/links", {
      email: "a@b.c",
    })
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ error: { code: "conflict" } })
  })

  it("is 503 with no center", async () => {
    const handler = referralRoutes({
      userOf: () => ({ id: "u1" }),
      waitlist: make(null).waitlist,
    })
    expect((await call(handler, "GET", "/api/referrals/links")).status).toBe(
      503,
    )
  })
})
