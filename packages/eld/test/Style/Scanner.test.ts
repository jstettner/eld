import { visibleWidth } from "@earendil-works/pi-tui"
import { describe, expect, it } from "@effect/vitest"
import * as Scanner from "eld/Style/Scanner"
import { stripVTControlCharacters as plain } from "node:util"

const frames = Array.from({ length: 200 }, (_, frame) => frame)

const lead = (frame: number) => Scanner.cells(frame).indexOf(0)

const brightness = (frame: number) =>
  (Scanner.pulse(frame, "dark", "truecolor")("┃").match(/38;2;(\d+);(\d+);(\d+)m/)?.slice(1) ?? []).reduce(
    (sum, channel) => sum + Number(channel),
    0
  )

describe("Scanner", () => {
  it("moves its lead at most one cell a frame", () => {
    for (const frame of frames.slice(1)) {
      const [before, after] = [lead(frame - 1), lead(frame)]

      if (before >= 0 && after >= 0) expect(Math.abs(after - before)).toBeLessThanOrEqual(1)
    }
  })

  it("sweeps to both ends and back", () => {
    const leads = frames.map(lead).filter((cell) => cell >= 0)
    const width = Scanner.cells(0).length

    expect(Math.min(...leads)).toBe(0)
    expect(Math.max(...leads)).toBe(width - 1)
    expect(leads.some((cell, index) => index > 0 && cell < leads[index - 1]!)).toBe(true)
  })

  it("trails behind the lead as it moves right", () => {
    expect(Scanner.cells(4).slice(0, 5)).toEqual([4, 3, 2, 1, 0])
  })

  it("lets the trail burn out while it rests", () => {
    const resting = frames.map((frame) => Scanner.cells(frame).filter((index) => index >= 0 && index < 6).length)

    expect(resting.some((lit) => lit === 0)).toBe(true)
  })

  it("advances one frame per interval", () => {
    expect([0, 1, 2].map((step) => Scanner.at(step * Scanner.interval + 1))).toEqual([0, 1, 2])
  })

  it("pulses brightest as a sweep lands and fades while it rests", () => {
    const levels = frames.map(brightness)
    const landing = frames.findIndex((frame) => lead(frame) === Scanner.cells(0).length - 1)
    const resting = frames.filter((frame) => Scanner.cells(frame).every((index) => index < 0 || index >= 6))

    expect(levels[landing]).toBe(Math.max(...levels))
    expect(Math.min(...resting.map(brightness))).toBeLessThan(levels[landing]! / 2)
  })

  it("draws one glyph per cell", () => {
    const drawn = Scanner.draw(5, "dark", "truecolor")

    expect(visibleWidth(drawn)).toBe(Scanner.cells(5).length)
    expect(new Set(plain(drawn))).toEqual(new Set(["■", "⬝"]))
  })
})
