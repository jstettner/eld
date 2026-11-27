import { describe, expect, it } from "@effect/vitest"
import { Schema } from "effect"
import * as Eval from "../src/Eval.ts"

const vault = (files: Readonly<Record<string, string>>) => Schema.decodeSync(Eval.Snapshot)(files)

const why = Eval.Check.cases.Exists.fields.why.make("w")

const pattern = (text: string) => Eval.Pattern.make(text)

const before = vault({ "people/Maya Chen.md": "# Maya Chen", "topics/Interview.md": "# Interview" })

describe("Eval.judge", () => {
  const after = vault({
    "people/Maya Chen.md": "# Maya Chen",
    "topics/Interview.md": "# Interview",
    "events/Thanksgiving 2026.md": "Attendees: [[Maya Chen]]"
  })

  it("finds a note by its path, whatever the case", () => {
    expect(
      Eval.judge(before, after, Eval.Check.cases.Exists.make({ path: pattern("^events/.*thanksgiving"), why }))._tag
    )
      .toBe("Passed")
    expect(Eval.judge(before, after, Eval.Check.cases.Missing.make({ path: pattern("^events/.*maya"), why }))._tag)
      .toBe("Passed")
  })

  it("reads what a matching note says", () => {
    expect(
      Eval.judge(
        before,
        after,
        Eval.Check.cases.Contains.make({ path: pattern("^events/"), text: pattern("\\[\\[Maya Chen\\]\\]"), why })
      )
        ._tag
    ).toBe("Passed")
    expect(
      Eval.judge(
        before,
        after,
        Eval.Check.cases.Contains.make({ path: pattern("^events/"), text: pattern("flight"), why })
      )._tag
    )
      .toBe("Failed")
  })

  it("tells an untouched note and an untouched vault from changed ones", () => {
    expect(
      Eval.judge(
        before,
        after,
        Eval.Check.cases.Same.make({ path: Eval.Check.cases.Same.fields.path.make("topics/Interview.md"), why })
      )._tag
    ).toBe(
      "Passed"
    )
    expect(Eval.judge(before, after, Eval.Check.cases.Unchanged.make({ why }))._tag).toBe("Failed")
    expect(Eval.judge(before, before, Eval.Check.cases.Unchanged.make({ why }))._tag).toBe("Passed")
  })
})
