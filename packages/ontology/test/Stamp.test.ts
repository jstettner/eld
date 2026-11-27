import { describe, expect, it } from "@effect/vitest"
import { Option } from "effect"
import { Time } from "eld"
import * as Stamp from "../src/Stamp.ts"

const local = (year: number, month: number, day: number, hour: number, minute: number) =>
  Time.EpochMillis.make(new Date(year, month - 1, day, hour, minute).getTime())

const run = { from: local(2026, 11, 26, 22, 13), to: local(2026, 11, 26, 22, 16) }

const born = Stamp.Stamp.make("2026-11-26 22:16")

const note = (created: string) => `---\ncreated: ${created}\naliases: []\n---\nTags:\n\n# Note\n`

describe("Stamp.correct", () => {
  it("leaves a created time from during the run alone", () => {
    expect(Stamp.correct(note("2026-11-26 22:14"), born, run)).toEqual(Option.none())
  })

  it("replaces an invented time with when the note was made", () => {
    expect(Stamp.correct(note("2026-11-27 10:20"), born, run)).toEqual(Option.some(note("2026-11-26 22:16")))
    expect(Stamp.correct(note("2026-11-26"), born, run)).toEqual(Option.some(note("2026-11-26 22:16")))
  })

  it("only touches the frontmatter", () => {
    const text = `${note("2026-01-01 09:00")}\ncreated: 2026-01-01 09:00 is mentioned here\n`

    expect(
      Option.map(
        Stamp.correct(text, born, run),
        (fixed) => fixed.endsWith("created: 2026-01-01 09:00 is mentioned here\n")
      )
    )
      .toEqual(Option.some(true))
  })

  it("leaves a note without frontmatter alone", () => {
    expect(Stamp.correct("# Note\n", born, run)).toEqual(Option.none())
  })
})
