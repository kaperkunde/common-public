import { describe, expect, it } from "vitest"

import { createFakeKaido, type FakeKaido } from "./testing"

const post = (fake: FakeKaido, body: unknown, key = fake.key) =>
  fake
    .fetch(`${fake.url}/api/v1/reports`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "idempotency-key": "k1" },
      body: JSON.stringify(body),
    })
    .then((response) => response.status)

const good = { reporter: "u1", text: "x", email: "a@example.org" }

describe("createFakeKaido", () => {
  it("counts a repeated Idempotency-Key once", async () => {
    const fake = createFakeKaido()
    expect(await post(fake, good)).toBe(201)
    expect(await post(fake, good)).toBe(201)
    expect(fake.reports).toEqual([good])
    fake.reset()
    expect(fake.reports).toEqual([])
  })

  it("refuses what Kaido refuses", async () => {
    const fake = createFakeKaido()
    expect(await post(fake, good, "wrong")).toBe(401)
    expect(await post(fake, { ...good, email: undefined })).toBe(403)
    for (const bad of [
      [],
      { ...good, extra: 1 },
      { ...good, reporter: " " },
      { ...good, reporter: "x".repeat(201) },
      { ...good, text: "x".repeat(10_001) },
      { ...good, email: "nope" },
      { ...good, emailTrusted: "yes" },
      { ...good, issueId: 0 },
      { ...good, logs: {} },
      { ...good, logs: [{ name: "", text: "x" }] },
      { ...good, logs: [{ name: "x".repeat(101), text: "x" }] },
      { ...good, logs: [{ name: "a" }] },
      { ...good, logs: Array(6).fill({ name: "a", text: "x" }) },
      { ...good, logs: [{ name: "a", text: "x".repeat(1024 * 1024 + 1) }] },
      { ...good, metadata: { a: {} } },
      { ...good, metadata: { a: "x".repeat(501) } },
      {
        ...good,
        metadata: Object.fromEntries(
          Array.from({ length: 21 }, (_, i) => [i, 1]),
        ),
      },
    ])
      expect(await post(fake, bad)).toBe(400)
    expect(fake.reports).toEqual([])
  })
})
