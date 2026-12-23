/** @vitest-environment happy-dom */
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import { ReportForm, type ReportFormProps } from "./react"

let root: Root | null = null
let host: HTMLElement | null = null

beforeAll(() => {
  ;(
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true
})
afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

const mount = async (
  status: unknown,
  answers: Response[] = [],
  props: Partial<ReportFormProps> = {},
) => {
  const doFetch = vi.fn<typeof fetch>(async (_url, init) =>
    init?.method === "POST" ? answers.shift()! : Response.json(status),
  )
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
  await act(async () =>
    root!.render(
      <ReportForm action="/api/report" fetch={doFetch} {...props} />,
    ),
  )
  const submit = async (values: Record<string, string>) => {
    for (const [name, value] of Object.entries(values))
      host!.querySelector<HTMLInputElement>(`[name=${name}]`)!.value = value
    await act(async () => {
      host!
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
    })
  }
  return { host, doFetch, submit }
}

describe("ReportForm", () => {
  it("shows nothing where reporting is off", async () => {
    const { host } = await mount({ enabled: false, signedIn: false })
    expect(host.innerHTML).toBe("")
  })

  it("asks for an email only when signed out", async () => {
    const signedIn = await mount({ enabled: true, signedIn: true })
    expect(signedIn.host.querySelector("[name=email]")).toBeNull()
    act(() => root?.unmount())
    const signedOut = await mount({ enabled: true, signedIn: false })
    const field = signedOut.host.querySelector("[name=email]")!
    expect(
      signedOut.host.querySelector(`label[for="${field.id}"]`),
    ).not.toBeNull()
  })

  it("shows why it was refused, keeps the text, then sends", async () => {
    const onSent = vi.fn()
    const { host, doFetch, submit } = await mount(
      { enabled: true, signedIn: false },
      [
        Response.json(
          { ok: false, code: "INVALID", message: "Add it.", field: "email" },
          { status: 400 },
        ),
        Response.json({ ok: true }),
      ],
      { page: "/board", extra: { teamId: "r1", text: "no" }, onSent },
    )
    await submit({ text: "It fails" })
    expect(host.querySelector("[role=alert]")!.textContent).toBe("Add it.")
    expect(
      host.querySelector("[name=email]")!.getAttribute("aria-invalid"),
    ).toBe("true")
    expect(host.querySelector("textarea")!.value).toBe("It fails")
    await submit({ email: "a@example.org" })
    expect(host.querySelector("[role=status]")).not.toBeNull()
    expect(onSent).toHaveBeenCalledOnce()
    expect(JSON.parse(doFetch.mock.calls[2]![1]!.body as string)).toEqual({
      teamId: "r1",
      text: "It fails",
      email: "a@example.org",
      page: "/board",
    })
  })

  it("says so when the answer is not the route's", async () => {
    const { host, submit } = await mount({ enabled: true, signedIn: true }, [
      new Response("<html>", { status: 502 }),
    ])
    await submit({ text: "x" })
    expect(host.querySelector("[role=alert]")!.textContent).toMatch(/not sent/)
  })
})
