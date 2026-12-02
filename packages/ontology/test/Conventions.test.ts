import { describe, expect, it } from "@effect/vitest"
import * as Conventions from "../src/Conventions.ts"
import * as Overview from "../src/Overview.ts"

const known = Conventions.catalog([
  Conventions.VaultPath.make("tags/shopping.md"),
  Conventions.VaultPath.make("tags/family.md"),
  Conventions.VaultPath.make("people/Rosa Alvarez.md"),
  Conventions.VaultPath.make("topics/Garden.md")
])

const tags = (path: string, text: string) =>
  Conventions.problems(Conventions.VaultPath.make(path), Overview.NoteText.make(text), known).map((problem) =>
    problem._tag
  )

const fixes = (text: string) =>
  Conventions.problems(Conventions.VaultPath.make("tasks/Water the plants.md"), Overview.NoteText.make(text), known)
    .map(Conventions.describe)

const task = (header: string, body = "## Log\n") =>
  `---\ncreated: 2026-10-12 15:40\naliases: []\n---\n${header}\n\n# Water the plants\n\n${body}`

describe("Conventions.problems", () => {
  it("passes a note shaped like the templates", () => {
    expect(tags("tasks/Water the plants.md", task("Tags: [[family]]\nStatus: open\nDue: 2026-10-14\nRemind:"))).toEqual(
      []
    )
    expect(tags("tasks/Water the plants.md", task("Tags:\nStatus: waiting on the plumber"))).toEqual([])
  })

  it("finds fields inside the frontmatter and a missing aliases", () => {
    const text = "---\ncreated: 2026-10-12 15:41\nTags: [[family]]\nStatus: open\n---\n\n# Water the plants\n"

    expect(tags("tasks/Water the plants.md", text)).toEqual(["Misplaced", "Misplaced", "Keys"])
  })

  it("finds tags written in the body instead of on the Tags: line", () => {
    expect(tags("tasks/Water the plants.md", task("Tags:", "Notes.\n\nTags: [[family]]\n"))).toEqual(["Misplaced"])
  })

  it("finds malformed values and tags without a stub", () => {
    expect(tags("tasks/Water the plants.md", task("Tags: family, shopping"))).toEqual(["Malformed"])
    expect(tags("tasks/Water the plants.md", task("Tags: [[wish-list]]"))).toEqual(["Unstubbed"])
    expect(tags("tasks/Water the plants.md", task("Tags:\nRemind: Friday morning"))).toEqual(["Malformed"])
    expect(tags("tasks/Water the plants.md", task("Tags:\nStatus: finished"))).toEqual(["Malformed"])
  })

  it("finds a date-only created, a wrong title, and a file that isn't a note", () => {
    expect(tags("tasks/Water the plants.md", task("Tags:").replace("2026-10-12 15:40", "2026-10-12"))).toEqual([
      "Created"
    ])
    expect(tags("tasks/Repot the fern.md", task("Tags:"))).toEqual(["Untitled"])
    expect(tags("topics/Review", "")).toEqual(["NotNote"])
    expect(tags("topics/Review.md", "# Review\n")).toEqual(["NoFrontmatter"])
  })

  it("finds broken wikilinks in attendees and the body, while ignoring code and allowing headings and aliases", () => {
    expect(
      tags(
        "tasks/Water the plants.md",
        task(
          "Tags: [[family]]\nAttendees: [[Rosa Alvarez]]",
          "See [[Garden#Ferns|the fern shelf]], | [[Rosa Alvarez\\|Rosa]] |, and [[Water the plants]].\n\n`[[Not a note]]`\n\n```md\n[[Also ignored]]\n```\n"
        )
      )
    ).toEqual([])

    expect(
      tags(
        "tasks/Water the plants.md",
        task("Tags:\nAttendees: [[Nobody]]", "Follow up with [[Missing Person]] and [[Rosa Alvarez\\]].\n")
      )
    ).toEqual(["BrokenLink", "BrokenLink", "BrokenLink"])
  })

  it("names the fix: where a field goes, existing tags for an unstubbed tag, or the missing note title", () => {
    expect(fixes(task("Tags:", "Tags: [[family]]\n")).some((fix) => fix.includes("above the # title"))).toBe(true)

    const unstubbed = fixes(task("Tags: [[wish-list]]")).find((fix) => fix.includes("tags/wish-list.md"))

    expect(unstubbed).toContain("[[family]]")
    expect(unstubbed).toContain("[[shopping]]")

    expect(fixes(task("Tags:", "Check [[No Such Note]].\n")).some((fix) => fix.includes("[[No Such Note]]"))).toBe(true)
  })
})
