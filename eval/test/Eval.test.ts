import { describe, expect, it } from "@effect/vitest"
import type * as Stamp from "@eld/ontology/Stamp"
import { Schema } from "effect"
import { Time } from "eld"
import * as Eval from "../ontology/Eval.ts"

const vault = (files: Readonly<Record<string, string>>) => Schema.decodeSync(Eval.Snapshot)(files)

const why = Eval.Check.cases.Exists.fields.why.make("w")

const pattern = (text: string) => Eval.Pattern.make(text)

const window: Stamp.Window = {
  from: Time.EpochMillis.make(new Date(2026, 10, 23, 18, 0).getTime()),
  to: Time.EpochMillis.make(new Date(2026, 10, 23, 18, 2).getTime())
}

const before = vault({ "people/Rosa Alvarez.md": "# Rosa Alvarez", "topics/Interview.md": "# Interview" })

const wishlist = (tags: string, body = "Things to buy.") => `---\n---\nTags: ${tags}\n\n# Wishlist\n\n${body}`

const task = (body: string, sections = "") =>
  `---\ncreated: 2026-11-20 14:00\naliases: []\n---\nTags:\nStatus: done\n\n# Call\n\n${body}\n${sections}## Log\n- 2026-11-20 It still needs to reschedule.\n`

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

  it("tells an untouched vault from a changed one", () => {
    expect(Eval.judge(before, after, window, Eval.Check.cases.Unchanged.make({ why }))._tag).toBe("Failed")
    expect(Eval.judge(before, before, window, Eval.Check.cases.Unchanged.make({ why }))._tag).toBe("Passed")
  })

  it("finds tags the notes share on their Tags: lines, and ignores the rest of the body", () => {
    const list = "---\ncreated: 2026-11-23 18:01\n---\nTags: [[collection]] [[shopping]]\n\n# Black Friday 2026\n"
    const start = vault({ "topics/Wishlist.md": wishlist("[[collection]]") })

    const share = Eval.Check.cases.Share.make({
      path: pattern("^events/"),
      other: Eval.Check.cases.Body.fields.path.make("topics/Wishlist.md"),
      ignoring: Schema.decodeSync(Eval.Check.cases.Share.fields.ignoring)(["collection"]),
      why
    })

    const body = Eval.Check.cases.Body.make({ path: Eval.Check.cases.Body.fields.path.make("topics/Wishlist.md"), why })

    const tagged = vault({
      "topics/Wishlist.md": wishlist("[[collection]] [[shopping]]"),
      "events/Black Friday 2026.md": list
    })

    const untagged = vault({ "topics/Wishlist.md": wishlist("[[collection]]"), "events/Black Friday 2026.md": list })

    const pointed = vault({
      "topics/Wishlist.md": wishlist("[[collection]] [[shopping]]", "Things to buy. See [[Black Friday 2026]]."),
      "events/Black Friday 2026.md": list
    })

    expect(Eval.judge(start, tagged, window, share)._tag).toBe("Passed")
    expect(Eval.judge(start, untagged, window, share)._tag).toBe("Failed")
    expect(Eval.judge(start, tagged, window, body)._tag).toBe("Passed")
    expect(Eval.judge(start, pointed, window, body)._tag).toBe("Failed")
  })

  it("tells a task whose body still says it's pending, and one that grew a section, from tidy ones", () => {
    const start = vault({ "tasks/Call.md": task("The user needs to reschedule.") })

    const lacks = Eval.Check.cases.Lacks.make({
      path: pattern("^tasks/Call\\.md$"),
      text: pattern("^(?!- ).*needs to reschedule"),
      why
    })

    const kept = Eval.Check.cases.Sections.make({
      path: Eval.Check.cases.Sections.fields.path.make("tasks/Call.md"),
      why
    })

    expect(Eval.judge(start, start, window, lacks)._tag).toBe("Failed")
    expect(Eval.judge(start, vault({ "tasks/Call.md": task("Dropped; not rescheduled.") }), window, lacks)._tag).toBe(
      "Passed"
    )
    expect(Eval.judge(start, vault({}), window, lacks)._tag).toBe("Failed")
    expect(Eval.judge(start, vault({ "tasks/Call.md": task("x", "## Another alert\n\n") }), window, kept)._tag).toBe(
      "Failed"
    )
    expect(Eval.judge(start, vault({ "tasks/Call.md": task("y") }), window, kept)._tag).toBe("Passed")
  })

  it("holds every note the run wrote to the vault's note shape, and ignores the ones it didn't touch", () => {
    const valid = Eval.Check.cases.Valid.make({ why })
    const broken = vault({ "topics/Old.md": "# Old\n" })
    const conventional = "---\ncreated: 2026-11-23 18:01\naliases: []\n---\nTags:\n\n# Picnic\n"

    expect(
      Eval.judge(broken, vault({ "topics/Old.md": "# Old\n", "events/Picnic.md": conventional }), window, valid)._tag
    )
      .toBe("Passed")
    expect(
      Eval.judge(
        broken,
        vault({ "topics/Old.md": "# Old\n", "events/Picnic.md": conventional.replace("Tags:", "Tags: [[x]]") }),
        window,
        valid
      )._tag
    ).toBe("Failed")
    expect(Eval.judge(broken, vault({ "topics/Old.md": "# Old\n", "topics/Review": "" }), window, valid)._tag).toBe(
      "Failed"
    )
  })
})
