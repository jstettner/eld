import { visibleWidth } from "@earendil-works/pi-tui"
import { describe, expect, it } from "@effect/vitest"
import * as Layout from "eld/Style/Layout"
import * as Mark from "eld/Style/Mark"

describe("Layout", () => {
  it("centers a block as one piece, keeping its rows aligned", () => {
    const lines = Layout.centered(40, ["abcd", "ab"])

    expect(lines.map((line) => line.indexOf("a"))).toEqual([18, 18])
  })

  it("never draws a centered block wider than the terminal", () => {
    const lines = Layout.centered(12, Mark.art("dark", "truecolor", (text) => text))

    for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(12)
  })

  it("flows items onto as few lines as fit the width", () => {
    expect(Layout.flow(11, ["one", "two", "three", "four"], " · ")).toEqual(["one · two", "three", "four"])
  })

  it("flows everything onto one line when it fits", () => {
    expect(Layout.flow(80, ["one", "two"], " · ")).toEqual(["one · two"])
  })

  it("puts the left text at the start and the right text at the end", () => {
    const line = Layout.spread(20, "left", "right")

    expect(line.startsWith("left")).toBe(true)
    expect(line.endsWith("right")).toBe(true)
    expect(visibleWidth(line)).toBe(20)
  })

  it("keeps a narrow row to its width, giving up the left text first", () => {
    const line = Layout.spread(8, "a long description", "high")

    expect(visibleWidth(line)).toBe(8)
    expect(line.endsWith("high")).toBe(true)
  })
})
