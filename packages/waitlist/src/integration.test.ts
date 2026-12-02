import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"

import {
  createTokenCenter,
  nodeHandler,
  webhookRoute,
} from "@kaperkunde/tokens/server"
import { startStub, type Stub } from "@kaperkunde/tokens/stub"
import type { WaitlistEntry } from "@kaperkunde/tokens"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { createWaitlist, type Settle } from "./server"

const SECRET = "whsec_waitlist"
const KEY = "tk_test_waitlist"

let stub: Stub
let hookServer: Server

// The app: a person is held until the center says otherwise.
const app = {
  people: new Map<string, { held: boolean; welcomed: boolean }>(),
  waitingMails: [] as string[],
  welcomes: [] as { to: string; bonus: number }[],
}

const settleHooks: Settle = {
  admit: async (entry) => {
    const person = app.people.get(entry.externalId ?? "")
    if (!person) return null
    person.held = false
    return person.welcomed ? null : { to: entry.email }
  },
  sendWelcome: async (entry, who) => {
    app.welcomes.push({
      to: who.to,
      bonus: entry.bonus.reduce((sum, row) => sum + row.micros, 0),
    })
  },
  markWelcomed: async (entry) => {
    const person = app.people.get(entry.externalId ?? "")
    if (person) person.welcomed = true
  },
}

const waitlist = () =>
  createWaitlist({
    center: () => createTokenCenter({ baseUrl: stub.url, apiKey: KEY }),
    whenUnconfigured: "hold",
    sendWaitingEmail: async (entry: WaitlistEntry) => {
      app.waitingMails.push(entry.email)
    },
  })

const control = (path: string, body: unknown = {}) =>
  fetch(`${stub.url}/stub/${path}`, {
    method: "POST",
    body: JSON.stringify(body),
  }).then((r) => r.json())

const until = async (check: () => boolean) => {
  for (let i = 0; i < 150 && !check(); i++)
    await new Promise((r) => setTimeout(r, 20))
  expect(check()).toBe(true)
}

beforeAll(async () => {
  const route = webhookRoute({
    secret: SECRET,
    handlers: { "waitlist.accepted": waitlist().acceptedHandler(settleHooks) },
  })
  hookServer = createServer(nodeHandler(route))
  await new Promise<void>((ok) => hookServer.listen(0, ok))
  stub = await startStub({
    port: 0,
    key: KEY,
    webhookUrl: `http://localhost:${(hookServer.address() as AddressInfo).port}/hook`,
    webhookSecret: SECRET,
  })
})

afterAll(async () => {
  await stub.close()
  await new Promise((ok) => hookServer.close(ok))
})

describe("a waiting list against the stub", () => {
  it("holds a sign-up, then welcomes it once the admin accepts", async () => {
    await control("waitlist/bonus", {
      bonus: [{ provider: "anthropic", micros: 5_000_000 }],
    })
    const list = waitlist()
    app.people.set("auth_ann", { held: true, welcomed: false })

    const decision = await list.join({
      email: "Ann@Example.com",
      externalId: "auth_ann",
      emailVerified: true,
      source: "signup",
    })
    expect(decision).toMatchObject({ admitted: false, status: "waiting" })
    expect(app.waitingMails).toEqual(["ann@example.com"])

    // A second join (the next request) mails nobody again.
    await list.join({ email: "ann@example.com", externalId: "auth_ann" })
    expect(app.waitingMails).toHaveLength(1)

    const entryId = (decision.entry as WaitlistEntry).id
    await control("waitlist/accept", { entryId })
    await until(() => app.welcomes.length === 1)
    expect(app.welcomes[0]).toEqual({ to: "ann@example.com", bonus: 5_000_000 })
    expect(app.people.get("auth_ann")).toEqual({ held: false, welcomed: true })

    // The self-heal agrees, and a second settle owes nothing.
    const healed = await list.check({ externalId: "auth_ann" })
    expect(healed).toMatchObject({ admitted: true, via: "admin" })
    expect(await list.settle(healed!.entry!, settleHooks)).toBe("nothing")
    expect(app.welcomes).toHaveLength(1)
  })

  it("reports a bypass as admitted without a welcome mail", async () => {
    const list = waitlist()
    app.people.set("auth_bo", { held: true, welcomed: false })
    await list.admitted({
      email: "bo@example.com",
      externalId: "auth_bo",
      via: "invite",
    })
    const decision = await list.check({ externalId: "auth_bo" })
    expect(decision).toMatchObject({ admitted: true, via: "invite" })
    expect(await list.settle(decision!.entry!, settleHooks)).toBe("nothing")
    expect(app.welcomes.map((w) => w.to)).not.toContain("bo@example.com")
    expect(app.waitingMails).not.toContain("bo@example.com")
  })

  it("holds when the center is down", async () => {
    await control("mode", { down: true })
    try {
      const decision = await waitlist().join({ email: "cy@example.com" })
      expect(decision).toMatchObject({ admitted: false, status: "unreported" })
    } finally {
      await control("mode", { down: false })
    }
  })
})
