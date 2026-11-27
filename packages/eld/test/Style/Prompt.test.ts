import { renderFakeCursor, visibleWidth } from "@earendil-works/pi-tui"
import { describe, expect, it } from "@effect/vitest"
import * as Prompt from "eld/Style/Prompt"

const shade = "\x1b[48;5;236m"

const cursor = "\x1b_pi:c\x07"

describe("Prompt", () => {
  it("keeps the panel's background through a reset inside the line", () => {
    const line = Prompt.panel(shade, "one\x1b[0mtwo")

    expect(line).toContain(`\x1b[0m${shade}two`)
  })

  it("fills a row to the full width, the edge outside the panel", () => {
    const row = Prompt.row(30, shade, "┃", "  eld", "high ")

    expect(visibleWidth(row)).toBe(30)
    expect(row.startsWith(`┃${shade}`)).toBe(true)
  })

  it("draws the edge over the line's first column of padding", () => {
    expect(Prompt.content(shade, "┃", "   hello  ")).toBe(`┃${Prompt.panel(shade, "  hello ")} `)
  })

  it("leaves the last column unpainted, so the panel never touches the pane's side", () => {
    for (
      const line of [
        Prompt.row(30, shade, "┃", "  eld", "high "),
        Prompt.content(shade, "┃", `   hello${" ".repeat(22)}`)
      ]
    ) expect(line.endsWith("\x1b[49m ")).toBe(true)
  })

  it("leaves a line without padding whole, cursor and all", () => {
    expect(Prompt.content(shade, "┃", `${cursor}hello`)).toContain(`${cursor}hello`)
  })

  it("starts the hint under the cursor and keeps the line's width", () => {
    const line = Prompt.hinted(`   ${cursor}${renderFakeCursor(" ")}${" ".repeat(26)}`, "Ask anything", 30, String)

    expect(line).toContain(`${cursor}${renderFakeCursor("A")}sk anything`)
    expect(visibleWidth(line)).toBe(30)
  })

  it("keeps the cursor when no hint fits", () => {
    const line = Prompt.hinted(`   ${cursor}${renderFakeCursor(" ")}  `, "Ask anything", 6, String)

    expect(line).toContain(`${cursor}${renderFakeCursor(" ")}`)
    expect(visibleWidth(line)).toBe(6)
  })

  it("cuts a hint too long for the line", () => {
    const line = Prompt.hinted(" ".repeat(12), "Ask anything about this week", 12, String)

    expect(visibleWidth(line)).toBe(12)
    expect(line).toContain("…")
  })

  it("closes the panel with a half row as wide as the prompt", () => {
    const base = Prompt.base(24, "╹", "\x1b[38;5;236m")

    expect(visibleWidth(base)).toBe(24)
    expect(base.endsWith("▀\x1b[39m ")).toBe(true)
  })
})
