import { visibleWidth } from "@earendil-works/pi-tui"
import { describe, expect, it } from "@effect/vitest"
import * as Mark from "eld/Style/Mark"
import { stripVTControlCharacters as plain } from "node:util"

const luminance = (appearance: "dark" | "light", t: number) => {
  const color = Mark.heat(appearance, t)

  return color.kind === "rgb" ? color.r + color.g + color.b : Number.NaN
}

describe("Mark", () => {
  it("draws li, fire: a broken line between two whole ones", () => {
    const [top, middle, bottom] = Mark.art("dark", "truecolor", (text) => text).map((line) =>
      plain(line).split("   ")[0]!
    )

    expect(top).not.toContain(" ")
    expect(bottom).not.toContain(" ")
    expect(middle!.trim()).toContain(" ")
    expect(middle!.length).toBe(top!.length)
  })

  it("draws every row of the mark and wordmark to one width", () => {
    const widths = Mark.art("light", "256color", (text) => `\x1b[1m${text}\x1b[22m`).map(visibleWidth)

    expect(new Set(widths).size).toBe(1)
  })

  it("holds the fire's ends for heat outside zero to one", () => {
    expect(Mark.heat("dark", -2)).toEqual(Mark.heat("dark", 0))
    expect(Mark.heat("dark", 3)).toEqual(Mark.heat("dark", 1))
  })

  it("cools from tip to ember", () => {
    const steps = [0, 0.25, 0.5, 0.75, 1].map((t) => luminance("dark", t))

    expect(steps).toEqual(steps.toSorted((a, b) => b - a))
  })

  it("burns darker on a light terminal than on a dark one", () => {
    for (const t of [0, 0.3, 0.6, 1]) expect(luminance("light", t)).toBeLessThan(luminance("dark", t))
  })
})
