import { describe, expect, it } from "vitest"

import { THEME_TOKENS, presetCss } from "../apply"
import { presets } from "../presets"

describe("theme presets", () => {
  it("has the named themes, each once", () => {
    const names = presets.map((p) => p.name)
    expect(names).toEqual(expect.arrayContaining(["claude", "twitter"]))
    expect(new Set(names).size).toBe(names.length)
  })

  it("carries only known tokens with values that cannot break out of the rule", () => {
    for (const preset of presets) {
      for (const styles of [preset.light, preset.dark]) {
        for (const [token, value] of Object.entries(styles)) {
          expect(THEME_TOKENS).toContain(token)
          expect(value, `${preset.name} ${token}`).toMatch(/^[#\w.,%()/\s-]+$/)
        }
      }
    }
  })

  it("writes a light and a dark rule that outrank globals.css", () => {
    const css = presetCss(presets.find((p) => p.name === "claude")!)
    expect(css).toMatch(/^html:root \{ --background: /)
    expect(css).toMatch(/\nhtml\.dark:root \{ --background: /)
  })
})
