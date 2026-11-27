import { describe, expect, it } from "@effect/vitest"
import * as Conventions from "../src/Conventions.ts"
import * as Overview from "../src/Overview.ts"

const stubs: ReadonlySet<Conventions.Tag> = new Set([Conventions.Tag.make("shopping"), Conventions.Tag.make("family")])

const tags = (path: string, text: string) =>
  Conventions.problems(Conventions.VaultPath.make(path), Overview.NoteText.make(text), stubs).map((problem) =>
    problem._tag
  )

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

  it("names the fix: where a field goes, or the tag stub to create", () => {
    const fixes = (text: string) =>
      Conventions.problems(Conventions.VaultPath.make("tasks/Water the plants.md"), Overview.NoteText.make(text), stubs)
        .map(Conventions.describe)

    expect(fixes(task("Tags:", "Tags: [[family]]\n")).some((fix) => fix.includes("above the # title"))).toBe(true)
    expect(fixes(task("Tags: [[wish-list]]")).some((fix) => fix.includes("tags/wish-list.md"))).toBe(true)
  })
})
