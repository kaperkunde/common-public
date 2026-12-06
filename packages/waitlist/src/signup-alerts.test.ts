import { signWebhook, webhookRoute } from "@kaperkunde/tokens/server"
import type { WaitlistEntry } from "@kaperkunde/tokens"
import { describe, expect, it, vi } from "vitest"

import { signupAlertEmail, signupDigestEmail } from "./emails"
import { signupAlertHandlers, type SignupAlertOptions } from "./server"

const SECRET = "whsec_alerts"

const entry = (patch: Partial<WaitlistEntry> = {}): WaitlistEntry => ({
  id: "wl_1",
  email: "ann@example.com",
  emailVerified: true,
  externalId: "u1",
  walletUserId: null,
  displayName: "Ann",
  source: "signup",
  details: { "How will you use it?": "Parties" },
  status: "waiting",
  via: null,
  joinedAt: "2026-12-06T10:00:00.000Z",
  decidedAt: null,
  bonus: [],
  inviteCodeId: null,
  ...patch,
})

const envelope = (id: string, type: string, data: unknown) =>
  JSON.stringify({
    id,
    type,
    createdAt: "2026-12-06T10:00:00.000Z",
    appId: "app_1",
    livemode: false,
    data,
  })

const joined = (
  id = "evt_1",
  patch: Partial<WaitlistEntry> = {},
  test = false,
) =>
  envelope(id, "waitlist.joined", {
    userId: "u1",
    entry: entry(patch),
    waiting: 3,
    reviewUrl: "https://center.test/admin/waitlist?entry=wl_1",
    ...(test ? { test: true } : {}),
  })

const post = (body: string) =>
  new Request("http://app.test/api/tokens/webhook", {
    method: "POST",
    headers: { "token-signature": signWebhook(body, SECRET) },
    body,
  })

const setup = (
  patch: Partial<SignupAlertOptions> = {},
  admins: string[] = ["a@app.test", "b@app.test"],
) => {
  const send = vi.fn<SignupAlertOptions["send"]>(async () => undefined)
  const route = webhookRoute({
    secret: SECRET,
    handlers: signupAlertHandlers({
      appName: "Demo",
      siteUrl: "https://demo.test",
      to: () => admins,
      send,
      ...patch,
    } as SignupAlertOptions),
    onError: () => {},
  })
  return { send, route }
}

describe("signupAlertHandlers", () => {
  it("mails each admin once and answers 200 with token-handled", async () => {
    const { send, route } = setup()
    const response = await route(post(joined()))
    expect(response.status).toBe(200)
    expect(response.headers.get("token-handled")).toBe("1")
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls.map(([m]) => m.to)).toEqual([
      "a@app.test",
      "b@app.test",
    ])
    expect(send.mock.calls[0]![0]).toMatchObject({
      subject: "New signup for Demo: ann@example.com",
      cta: {
        text: "Review the waiting list",
        url: "https://center.test/admin/waitlist?entry=wl_1",
      },
    })
  })

  it("sends nothing for a repeat of the same event id and still answers handled", async () => {
    const { send, route } = setup()
    await route(post(joined("evt_dup")))
    const again = await route(post(joined("evt_dup")))
    expect(again.status).toBe(200)
    expect(again.headers.get("token-handled")).toBe("1")
    expect(send).toHaveBeenCalledTimes(2)
  })

  it("answers 500 without the header when a send rejects, and mails again on the retry", async () => {
    const { send, route } = setup()
    send.mockRejectedValueOnce(new Error("smtp down"))
    const failed = await route(post(joined("evt_retry")))
    expect(failed.status).toBe(500)
    expect(failed.headers.get("token-handled")).toBeNull()
    const retry = await route(post(joined("evt_retry")))
    expect(retry.status).toBe(200)
    expect(retry.headers.get("token-handled")).toBe("1")
    // first try: both admins attempted; the retry: both again, since nothing was remembered
    expect(send).toHaveBeenCalledTimes(4)
  })

  it("answers 500 when there is no admin address", async () => {
    const { send, route } = setup({}, ["", "  "])
    const response = await route(post(joined("evt_none")))
    expect(response.status).toBe(500)
    expect(response.headers.get("token-handled")).toBeNull()
    expect(send).not.toHaveBeenCalled()
  })

  it("answers 200 without the header for a type it has no handler for", async () => {
    const { route } = setup()
    const body = envelope("evt_x", "balance.low", {})
    const response = await route(post(body))
    expect(response.status).toBe(200)
    expect(response.headers.get("token-handled")).toBeNull()
  })

  it("mails the digest with no address in it", async () => {
    const { send, route } = setup({}, ["a@app.test"])
    const response = await route(
      post(
        envelope("evt_d", "waitlist.digest", {
          userId: null,
          count: 25,
          waitingNew: 20,
          admittedNew: 5,
          waiting: 42,
          reviewUrl: "https://center.test/admin/waitlist",
        }),
      ),
    )
    expect(response.headers.get("token-handled")).toBe("1")
    const mail = send.mock.calls[0]![0]
    expect(mail.subject).toBe("25 new signups for Demo")
    expect(JSON.stringify(mail)).not.toContain("@example.com")
    expect(mail.cta).toEqual({
      text: "Review the waiting list",
      url: "https://center.test/admin/waitlist",
    })
  })

  it("marks a test send in the subject", async () => {
    const { send, route } = setup({}, ["a@app.test"])
    await route(post(joined("evt_t", {}, true)))
    expect(send.mock.calls[0]![0].subject).toBe(
      "[Test] New signup for Demo: ann@example.com",
    )
  })

  it("uses a durable seen/remember pair when given one", async () => {
    const store = new Set<string>()
    const { send, route } = setup(
      {
        seen: async (id) => store.has(id),
        remember: async (id) => void store.add(id),
      },
      ["a@app.test"],
    )
    await route(post(joined("evt_s")))
    await route(post(joined("evt_s")))
    expect(send).toHaveBeenCalledTimes(1)
    expect(store.has("evt_s")).toBe(true)
  })

  it("keeps only the last 500 ids in memory", async () => {
    const { send, route } = setup({}, ["a@app.test"])
    for (let i = 0; i < 501; i++) await route(post(joined(`evt_${i}`)))
    await route(post(joined("evt_500")))
    expect(send).toHaveBeenCalledTimes(501)
    await route(post(joined("evt_0")))
    expect(send).toHaveBeenCalledTimes(502)
  })
})

describe("signup templates", () => {
  const base = {
    appName: "Demo",
    siteUrl: "https://demo.test",
    waiting: 1,
    reviewUrl: "https://center.test/r",
  }

  it("a waiting sign-up has the line, the details, the count and the button", () => {
    const mail = signupAlertEmail({ ...base, entry: entry() })
    expect(mail.subject).toBe("New signup for Demo: ann@example.com")
    expect(mail.paragraphs).toEqual([
      "ann@example.com (verified), Ann, from signup",
      "How will you use it?: Parties",
      "1 person is waiting for Demo.",
    ])
    expect(mail.cta).toEqual({
      text: "Review the waiting list",
      url: "https://center.test/r",
    })
    expect(mail.reason).toBe(
      "You're receiving this because this address is an admin of Demo.",
    )
  })

  it("someone let in another way has no button and the link as a footnote", () => {
    const mail = signupAlertEmail({
      ...base,
      waiting: 4,
      entry: entry({ status: "accepted", via: "invite", emailVerified: false }),
    })
    expect(mail.subject).toBe("Demo: ann@example.com joined via invite")
    expect(mail.cta).toBeUndefined()
    expect(mail.footnote).toBe("https://center.test/r")
    expect(mail.paragraphs[0]).toContain("(not verified)")
  })

  it("a test starts the subject with [Test]", () => {
    expect(
      signupAlertEmail({ ...base, entry: entry(), test: true }).subject,
    ).toMatch(/^\[Test\] /)
    expect(
      signupAlertEmail({
        ...base,
        entry: entry({ status: "accepted", via: "open" }),
        test: true,
      }).subject,
    ).toBe("[Test] Demo: ann@example.com joined via open")
  })

  it("the digest says counts and nothing personal", () => {
    const mail = signupDigestEmail({
      ...base,
      count: 25,
      waitingNew: 20,
      admittedNew: 5,
      waiting: 30,
    })
    expect(mail.subject).toBe("25 new signups for Demo")
    expect(mail.paragraphs).toEqual([
      "Waiting for you: 20 (30 in all).",
      "Let in another way, nothing to do: 5.",
    ])
    expect(mail.cta?.text).toBe("Review the waiting list")
  })
})
