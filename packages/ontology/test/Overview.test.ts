import { describe, expect, it } from "@effect/vitest"
import * as Note from "../src/Note.ts"
import * as Overview from "../src/Overview.ts"

const task = `---
created: 2026-09-01 10:00
aliases: []
---
Tags: [[hiring]]
Status: waiting on Ben

# Hire a designer

Talking to [[Ben Hollis]] and [[Acme|Acme Inc]], plus | [[Ben Hollis\\|Ben]] |.

## Log
- 2026-09-02 first call
- 2026-09-10 second call
`

const person = `---
created: 2026-08-27 16:10
aliases: [Ben]
---
Tags: [[advisor]]

# Ben Hollis
`

const note = (path: string, text: string): Note.Note => ({
  path: Note.Path.make(path),
  text: Note.Text.make(text)
})

describe("Overview", () => {
  const rows = Overview.rows([note("tasks/Hire a designer.md", task), note("people/Ben Hollis.md", person)])

  it("reads a task's status, created date and Log", () => {
    expect(rows[0]).toMatchObject({
      status: "waiting on Ben",
      created: "2026-09-01",
      lastLog: "2026-09-10",
      bullets: 2,
      outbound: 3
    })
  })

  it("counts links into a note by its title, aliases and headings aside", () => {
    expect(rows[1]).toMatchObject({ inbound: 1, bullets: 0 })
    expect(rows[1]?.status).toBeUndefined()
    expect(rows[1]?.lastLog).toBeUndefined()
  })

  it("renders one table row per note", () => {
    expect(Overview.table(rows).split("\n")).toHaveLength(4)
  })
})
