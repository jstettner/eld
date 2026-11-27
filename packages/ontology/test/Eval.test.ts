import { describe, expect, it } from "@effect/vitest"
import { Schema } from "effect"
import { Time } from "eld"
import * as Eval from "../src/Eval.ts"

const vault = (files: Readonly<Record<string, string>>) => Schema.decodeSync(Eval.Snapshot)(files)

const why = Eval.Check.cases.Exists.fields.why.make("w")

const pattern = (text: string) => Eval.Pattern.make(text)

const window: Eval.Window = {
  from: Time.EpochMillis.make(new Date(2026, 10, 23, 18, 0).getTime()),
  to: Time.EpochMillis.make(new Date(2026, 10, 23, 18, 2).getTime())
}

const before = vault({ "people/Rosa Alvarez.md": "# Rosa Alvarez", "topics/Interview.md": "# Interview" })

describe("Eval.judge", () => {
  const after = vault({
    "people/Rosa Alvarez.md": "# Rosa Alvarez",
    "topics/Interview.md": "# Interview",
    "events/New Year's Eve 2026.md": "Attendees: [[Rosa Alvarez]]"
  })

  it("finds a note by its path, whatever the case", () => {
    expect(
      Eval.judge(before, after, window, Eval.Check.cases.Exists.make({ path: pattern("^events/.*new year"), why }))._tag
    )
      .toBe("Passed")
    expect(
      Eval.judge(before, after, window, Eval.Check.cases.Missing.make({ path: pattern("^events/.*rosa"), why }))._tag
    )
      .toBe("Passed")
  })

  it("reads what a matching note says", () => {
    expect(
      Eval.judge(
        before,
        after,
        window,
        Eval.Check.cases.Contains.make({ path: pattern("^events/"), text: pattern("\\[\\[Rosa Alvarez\\]\\]"), why })
      )
        ._tag
    ).toBe("Passed")
    expect(
      Eval.judge(
        before,
        after,
        window,
        Eval.Check.cases.Contains.make({ path: pattern("^events/"), text: pattern("flight"), why })
      )._tag
    )
      .toBe("Failed")
  })

  it("checks that new notes carry the time they were made", () => {
    const stamped = Eval.Check.cases.Stamped.make({ why })

    const made = (created: string) =>
      vault({ ...before, "people/Nadia Kerr.md": `---\ncreated: ${created}\naliases: []\n---\n# Nadia Kerr` })

    expect(Eval.judge(before, made("2026-11-23 18:01"), window, stamped)._tag).toBe("Passed")
    expect(Eval.judge(before, made("2026-11-24 10:20"), window, stamped)._tag).toBe("Failed")
    expect(Eval.judge(before, made("2026-11-23"), window, stamped)._tag).toBe("Failed")
  })

  it("tells an untouched note and an untouched vault from changed ones", () => {
    expect(
      Eval.judge(
        before,
        after,
        window,
        Eval.Check.cases.Same.make({ path: Eval.Check.cases.Same.fields.path.make("topics/Interview.md"), why })
      )._tag
    ).toBe(
      "Passed"
    )
    expect(Eval.judge(before, after, window, Eval.Check.cases.Unchanged.make({ why }))._tag).toBe("Failed")
    expect(Eval.judge(before, before, window, Eval.Check.cases.Unchanged.make({ why }))._tag).toBe("Passed")
  })
})
