import { describe, expect, it } from "@effect/vitest"
import { Option } from "effect"
import { Time } from "eld"
import * as Graph from "../src/Graph.ts"
import * as Note from "../src/Note.ts"

const note = (path: string, text: string): Note.Note => ({
  path: Note.Path.make(path),
  text: Note.Text.make(text)
})

const path = (value: string) => Note.Path.make(value)

describe("Graph.footer", () => {
  it("lists direct backlinks (including via aliases) and selective shared-tag neighbors", () => {
    const notes: ReadonlyArray<Note.Note> = [
      note(
        "people/Omar Haddad.md",
        "---\ncreated: 2026-11-10 11:00\naliases: [Omar]\n---\nTags: [[client]] [[shopping]]\n\n# Omar Haddad\n"
      ),
      note(
        "companies/Harbor Labs.md",
        "---\ncreated: 2026-08-27 16:10\naliases: []\n---\nTags: [[client]]\n\n# Harbor Labs\n\n[[Omar Haddad]] leads ops.\n"
      ),
      note(
        "tasks/Send packet.md",
        "---\ncreated: 2026-11-22 15:00\naliases: []\n---\nTags: [[compliance]]\n\n# Send packet\n\nRequested by [[Omar]].\n"
      ),
      note(
        "events/Holiday gifts.md",
        "---\ncreated: 2026-11-15 12:00\naliases: []\n---\nTags: [[collection]] [[shopping]]\n\n# Holiday gifts\n"
      )
    ]

    const rendered = Option.getOrElse(Graph.footer(notes, path("people/Omar Haddad.md")), () => "")

    expect(rendered).toContain("Backlinks (2): companies/Harbor Labs.md, tasks/Send packet.md")
    expect(rendered).toContain("Shared [[client]] (2 live): companies/Harbor Labs.md")
    expect(rendered).toContain("Shared [[shopping]] (2 live): events/Holiday gifts.md")
    expect(rendered).not.toContain("[[collection]]")
  })

  it("omits mega-bucket tags above the cluster cap while keeping selective tags", () => {
    const megaNotes = Array.from({ length: 16 }, (_, index) =>
      note(
        `topics/Tech ${index}.md`,
        `---\ncreated: 2026-11-01 09:00\naliases: []\n---\nTags: [[software]]${
          index < 3 ? " [[gaming]]" : ""
        }\n\n# Tech ${index}\n`
      ))

    const rendered = Option.getOrElse(Graph.footer(megaNotes, path("topics/Tech 0.md")), () => "")

    expect(rendered).toContain("Shared [[gaming]] (3 live): topics/Tech 1.md, topics/Tech 2.md")
    expect(rendered).not.toContain("[[software]]")
  })

  it("lists live members when reading a tag stub", () => {
    const notes: ReadonlyArray<Note.Note> = [
      note("tags/gaming.md", "---\ncreated: 2026-12-04 17:20\naliases: []\n---\n\n# gaming\n"),
      note("topics/Switch 2.md", "---\ncreated: 2026-12-04 17:20\naliases: []\n---\nTags: [[gaming]]\n\n# Switch 2\n"),
      note("archive/tasks/2026/Old game.md", "---\ncreated: 2026-01-01 09:00\naliases: []\n---\nTags: [[gaming]]\n")
    ]

    const rendered = Option.getOrElse(Graph.footer(notes, path("tags/gaming.md")), () => "")

    expect(rendered).toContain("Tag [[gaming]] (1 live): topics/Switch 2.md")
    expect(rendered).not.toContain("Old game")
  })

  it("returns none when a note has no backlinks and no selective shared tags", () => {
    const notes = [note("topics/Lone.md", "---\ncreated: 2026-11-01 09:00\naliases: []\n---\nTags:\n\n# Lone\n")]

    expect(Graph.footer(notes, path("topics/Lone.md"))).toEqual(Option.none())
  })

  it("matches block-list YAML aliases, ignores hidden dot-folders, and ignores Tags: inside body prose", () => {
    const notes: ReadonlyArray<Note.Note> = [
      note(
        "people/Omar Haddad.md",
        "---\ncreated: 2026-11-10 11:00\naliases:\n  - Omar\n  - Big O\n---\nTags:\n\n# Omar Haddad\n\nBody quote:\nTags: [[client]]\n"
      ),
      note(
        "tasks/Ping.md",
        "---\ncreated: 2026-11-11 09:00\naliases: []\n---\nTags: [[client]]\n\n# Ping\n\nFollow up with [[Big O]].\n"
      ),
      note(
        ".trash/Deleted.md",
        "---\ncreated: 2026-11-11 09:00\naliases: []\n---\nTags: [[client]]\n\n# Deleted\n\nMentions [[Omar]].\n"
      )
    ]

    const rendered = Option.getOrElse(Graph.footer(notes, path("people/Omar Haddad.md")), () => "")

    expect(rendered).toContain("Backlinks (1): tasks/Ping.md")
    expect(rendered).not.toContain(".trash/Deleted.md")
    expect(rendered).not.toContain("Shared [[client]]")
  })
})

describe("Graph.tagHealth", () => {
  const now = Time.EpochMillis.make(Date.parse("2026-12-07T18:00:00.000Z"))

  it("flags over-broad tags and stale singletons while ignoring fresh singletons, healthy tags, and collection", () => {
    const notes: ReadonlyArray<Note.Note> = [
      note("tags/software.md", "---\ncreated: 2026-08-01 09:00\naliases: []\n---\n\n# software\n"),
      note("tags/collection.md", "---\ncreated: 2026-08-01 09:00\naliases: []\n---\n\n# collection\n"),
      note("tags/old-lone.md", "---\ncreated: 2026-09-01 09:00\naliases: []\n---\n\n# old-lone\n"),
      note("tags/fresh-lone.md", "---\ncreated: 2026-12-04 09:00\naliases: []\n---\n\n# fresh-lone\n"),
      note("tags/healthy.md", "---\ncreated: 2026-09-01 09:00\naliases: []\n---\n\n# healthy\n"),
      ...Array.from({ length: 16 }, (_, index) =>
        note(
          `topics/Item ${index}.md`,
          `---\ncreated: 2026-10-01 09:00\naliases: []\n---\nTags: [[software]] [[collection]]${
            index < 3 ? " [[healthy]]" : ""
          }\n\n# Item ${index}\n`
        )),
      note(
        "topics/Lone old.md",
        "---\ncreated: 2026-09-01 09:00\naliases: []\n---\nTags: [[old-lone]]\n\n# Lone old\n"
      ),
      note(
        "topics/Lone fresh.md",
        "---\ncreated: 2026-12-04 09:00\naliases: []\n---\nTags: [[fresh-lone]]\n\n# Lone fresh\n"
      )
    ]

    const report = Option.getOrElse(Graph.tagHealth(notes, now), () => "")

    expect(report).toContain("[[software]] (16)")
    expect(report).toContain("[[old-lone]] (1)")
    expect(report).not.toContain("[[collection]]")
    expect(report).not.toContain("[[fresh-lone]]")
    expect(report).not.toContain("[[healthy]]")
  })

  it("returns none when every tag is healthy", () => {
    const notes: ReadonlyArray<Note.Note> = [
      note("tags/gaming.md", "---\ncreated: 2026-12-04 09:00\naliases: []\n---\n\n# gaming\n"),
      note("topics/Switch 2.md", "---\ncreated: 2026-12-04 09:00\naliases: []\n---\nTags: [[gaming]]\n\n# Switch 2\n")
    ]

    expect(Graph.tagHealth(notes, now)).toEqual(Option.none())
  })
})

const shellCmd = (value: string) => Graph.ShellCommand.make(value)

const shellOut = (value: string) => Graph.ShellOutput.make(value)

describe("Graph.bashFooter", () => {
  const notes: ReadonlyArray<Note.Note> = [
    note(
      "people/Omar Haddad.md",
      "---\ncreated: 2026-11-10 11:00\naliases: [Omar]\n---\nTags: [[client]]\n\n# Omar Haddad\n"
    ),
    note(
      "companies/Harbor Labs.md",
      "---\ncreated: 2026-08-27 16:10\naliases: []\n---\nTags: [[client]]\n\n# Harbor Labs\n\n[[Omar Haddad]] leads ops.\n"
    ),
    note(
      "tasks/Send packet.md",
      "---\ncreated: 2026-11-22 15:00\naliases: []\n---\nTags: [[compliance]]\n\n# Send packet\n\nRequested by [[Omar]].\n"
    ),
    note("topics/Notes.md", "---\ncreated: 2026-11-01 09:00\naliases: []\n---\nTags: [[client]]\n\n# Notes\n")
  ]

  it("appends [Graph: path] footers when bash reads concrete vault notes via cat/sed/head", () => {
    const rendered = Option.getOrElse(
      Graph.bashFooter(
        notes,
        shellCmd("cd ~/ontology && sed -n 1,40p \"people/Omar Haddad.md\"; cat \"companies/Harbor Labs.md\""),
        shellOut("")
      ),
      () => ""
    )

    expect(rendered).toContain("[Graph: people/Omar Haddad.md]")
    expect(rendered).toContain("Backlinks (2): companies/Harbor Labs.md, tasks/Send packet.md")
    expect(rendered).toContain("[Graph: companies/Harbor Labs.md]")
    expect(rendered).toContain("Shared [[client]] (3 live): people/Omar Haddad.md, topics/Notes.md")
  })

  it("matches globbed or looped vault reads via H1 headings in stdout", () => {
    const rendered = Option.getOrElse(
      Graph.bashFooter(
        notes,
        shellCmd("cd ~/ontology/people && for f in *.md; do cat \"$f\"; done"),
        shellOut("---\ncreated: 2026-11-10 11:00\n---\nTags: [[client]]\n\n# Omar Haddad\n")
      ),
      () => ""
    )

    expect(rendered).toContain("[Graph: people/Omar Haddad.md]")
    expect(rendered).toContain("Backlinks (2): companies/Harbor Labs.md, tasks/Send packet.md")
  })

  it("ignores rg searches piped to head, non-vault cat commands, and partial filename substrings", () => {
    expect(
      Graph.bashFooter(notes, shellCmd("rg -il \"omar\" ~/ontology | head -20"), shellOut("# Omar Haddad\n"))
    ).toEqual(Option.none())

    expect(
      Graph.bashFooter(notes, shellCmd("cat ~/other-project/Notes.md"), shellOut("# Notes\n"))
    ).toEqual(Option.none())

    expect(
      Graph.bashFooter(notes, shellCmd("cat ~/ontology/topics/MeetingNotes.md"), shellOut("# MeetingNotes\n"))
    ).toEqual(Option.none())
  })

  it("respects maxNotes, notes omitted count when truncated, and disables when maxNotes is 0", () => {
    const truncated = Option.getOrElse(
      Graph.bashFooter(
        notes,
        shellCmd(
          "cd ~/ontology && cat \"companies/Harbor Labs.md\" \"people/Omar Haddad.md\" \"topics/Notes.md\""
        ),
        shellOut(""),
        Graph.BashNoteLimit.make(1)
      ),
      () => ""
    )

    expect(truncated).toContain("[Graph: companies/Harbor Labs.md]")
    expect(truncated).not.toContain("[Graph: people/Omar Haddad.md]")
    expect(truncated).toContain("(+2 more notes omitted)")

    expect(
      Graph.bashFooter(
        notes,
        shellCmd("cd ~/ontology && cat \"people/Omar Haddad.md\""),
        shellOut("# Omar Haddad\n"),
        Graph.BashNoteLimit.make(0)
      )
    ).toEqual(Option.none())
  })
})
