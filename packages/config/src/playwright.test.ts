import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { appPlaywrightConfig, chromiumExecutable } from "./playwright"

describe("chromiumExecutable", () => {
  it("reads the one name, then the old one", () => {
    expect(chromiumExecutable({ PLAYWRIGHT_CHROMIUM_EXECUTABLE: " /a " })).toBe(
      "/a",
    )
    expect(chromiumExecutable({ PW_CHROMIUM_PATH: "/b" })).toBe("/b")
    expect(chromiumExecutable({ PLAYWRIGHT_CHROMIUM_EXECUTABLE: "  " })).toBe(
      undefined,
    )
    expect(chromiumExecutable({})).toBe(undefined)
  })

  describe("with a browsers folder", () => {
    let browsers: string
    beforeEach(() => {
      browsers = mkdtempSync(join(tmpdir(), "browsers-"))
      mkdirSync(join(browsers, "chromium-1"))
      writeFileSync(join(browsers, "chromium-1", "chrome"), "")
    })
    afterEach(() => rmSync(browsers, { recursive: true, force: true }))

    it("finds the preinstalled browser in it", () => {
      const link = join(browsers, "chromium")
      symlinkSync(join(browsers, "chromium-1", "chrome"), link)
      const env = { PLAYWRIGHT_BROWSERS_PATH: browsers }
      expect(chromiumExecutable(env)).toBe(link)
      expect(
        appPlaywrightConfig({}, env).use?.launchOptions?.executablePath,
      ).toBe(link)
    })

    it("lets a named browser win, and an empty name turn it off", () => {
      symlinkSync(
        join(browsers, "chromium-1", "chrome"),
        join(browsers, "chromium"),
      )
      const env = { PLAYWRIGHT_BROWSERS_PATH: browsers }
      expect(
        chromiumExecutable({ ...env, PLAYWRIGHT_CHROMIUM_EXECUTABLE: "/a" }),
      ).toBe("/a")
      expect(chromiumExecutable({ ...env, PW_CHROMIUM_PATH: "/b" })).toBe("/b")
      expect(
        chromiumExecutable({ ...env, PLAYWRIGHT_CHROMIUM_EXECUTABLE: "" }),
      ).toBe(undefined)
    })

    it("leaves Playwright's own browsers to Playwright", () => {
      const env = { PLAYWRIGHT_BROWSERS_PATH: browsers }
      expect(chromiumExecutable(env)).toBe(undefined)
      symlinkSync(join(browsers, "gone"), join(browsers, "chromium"))
      expect(chromiumExecutable(env)).toBe(undefined)
      expect(
        chromiumExecutable({ PLAYWRIGHT_BROWSERS_PATH: join(browsers, "no") }),
      ).toBe(undefined)
      expect(chromiumExecutable({ PLAYWRIGHT_BROWSERS_PATH: "0" })).toBe(
        undefined,
      )
    })
  })
})

describe("appPlaywrightConfig", () => {
  it("launches a preinstalled Chromium when one is named", () => {
    const config = appPlaywrightConfig(
      {},
      { PLAYWRIGHT_CHROMIUM_EXECUTABLE: "/opt/chromium" },
    )
    expect(config.use?.launchOptions?.executablePath).toBe("/opt/chromium")
  })

  it("lets the app override the base, merging use one level down", () => {
    const config = appPlaywrightConfig(
      { workers: 2, use: { baseURL: "http://localhost:3001" } },
      {},
    )
    expect(config.workers).toBe(2)
    expect(config.use?.baseURL).toBe("http://localhost:3001")
    expect(config.use?.trace).toBe("retain-on-failure")
    expect(config.use?.launchOptions).toBeUndefined()
  })
})
