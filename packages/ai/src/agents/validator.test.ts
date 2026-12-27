import { describe, expect, it } from "vitest"
import { askYesNo, ValidatorSilent } from "./validator"
import { callOf, reply, scriptedModel, userMsg } from "./testkit"

const layers = [{ id: "r", text: "Rules." }]

describe("askYesNo", () => {
  it("makes one call with the verdict tool and no breakpoints", async () => {
    const model = scriptedModel([reply([callOf("verdict", { yes: true })])])
    const yes = await askYesNo(
      "small",
      layers,
      [userMsg("delta", "ctx")],
      "Is it so?",
      { model },
    )
    expect(yes).toBe(true)
    const req = model.requests[0]
    expect(req.breakpoints).toEqual([])
    expect(req.model).toBe("small")
    expect(req.tools.map((t) => t.name)).toEqual(["verdict"])
    expect(req.messages.map((m) => m.content)).toEqual(["ctx", "Is it so?"])
  })

  it("asks once more when no verdict comes, then throws", async () => {
    const again = scriptedModel([
      reply([]),
      reply([callOf("verdict", { yes: false })]),
    ])
    expect(await askYesNo("s", layers, [], "?", { model: again })).toBe(false)
    expect(again.requests).toHaveLength(2)

    const never = scriptedModel([
      reply([]),
      reply([callOf("verdict", { yes: "yes" })]),
    ])
    await expect(
      askYesNo("s", layers, [], "?", { model: never }),
    ).rejects.toBeInstanceOf(ValidatorSilent)
  })
})
