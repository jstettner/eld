import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Option, Path } from "effect"
import { Time } from "eld"
import { utimesSync } from "node:fs"
import * as Archive from "../src/Archive.ts"
import * as ArchiveFiles from "../src/ArchiveFiles.ts"
import * as Note from "../src/Note.ts"
import { withVault } from "./vault.ts"

const now = Time.EpochMillis.make(Date.parse("2026-12-07T18:00:00.000Z"))

const old = Time.EpochMillis.make(Date.parse("2026-11-27T18:00:00.000Z"))

const fresh = Time.EpochMillis.make(Date.parse("2026-12-07T12:00:00.000Z"))

const candidate = (path: string, text: string, modified: Time.EpochMillis): Archive.Candidate => ({
  note: { path: Note.Path.make(path), text: Note.Text.make(text) },
  modified
})

describe("Archive.plan", () => {
  it("moves mature closed tasks with no reminder into archive/tasks/<year>/ and skips open, fresh, reminded, or colliding ones", () => {
    const done = "Status: done\nDue:\nRemind:\n\n# Old task\n"
    const open = "Status: open\nDue:\nRemind:\n\n# Open task\n"
    const reminded = "Status: done\nDue:\nRemind: 2026-12-09T09:00:00-05:00\n\n# Still reminded\n"

    const moves = Archive.plan(
      [
        candidate("tasks/Old task.md", done, old),
        candidate("tasks/Freshly closed.md", done, fresh),
        candidate("tasks/Open task.md", open, old),
        candidate("tasks/Still reminded.md", reminded, old),
        candidate("tasks/Already archived.md", done, old),
        candidate("people/Ben Hollis.md", done, old)
      ],
      new Set([Note.Path.make("archive/tasks/2026/Already archived.md")]),
      now
    )

    expect(moves).toEqual([
      {
        from: Note.Path.make("tasks/Old task.md"),
        to: Note.Path.make("archive/tasks/2026/Old task.md")
      }
    ])
  })

  it("ignores a done task whose age is still within the grace window", () => {
    const within = Time.EpochMillis.make(now - Archive.GRACE * 60_000 + 1000)

    expect(Archive.destination(candidate("tasks/Recent.md", "Status: done\n", within), now)).toEqual(Option.none())
  })
})

describe("ArchiveFiles.sync", () => {
  it.live("moves mature done tasks into archive/tasks/<year>/ while leaving open and recently closed tasks in tasks/", () =>
    withVault(
      Effect.fn(function*(vault) {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const tasks = path.join(vault, "tasks")

        yield* fs.makeDirectory(tasks, { recursive: true })

        const stale = path.join(tasks, "Old closed.md")
        const recent = path.join(tasks, "Just closed.md")
        const active = path.join(tasks, "Still open.md")

        yield* fs.writeFileString(stale, "Status: done\n\n# Old closed\n")
        yield* fs.writeFileString(recent, "Status: done\n\n# Just closed\n")
        yield* fs.writeFileString(active, "Status: open\n\n# Still open\n")

        const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60_000)

        utimesSync(stale, tenDaysAgo, tenDaysAgo)

        const year = tenDaysAgo.getFullYear()
        const moves = yield* ArchiveFiles.sync()

        expect(moves).toEqual([
          {
            from: Note.Path.make("tasks/Old closed.md"),
            to: Note.Path.make(`archive/tasks/${year}/Old closed.md`)
          }
        ])
        expect(yield* fs.exists(stale)).toBe(false)
        expect(yield* fs.exists(path.join(vault, "archive", "tasks", String(year), "Old closed.md"))).toBe(true)
        expect(yield* fs.exists(recent)).toBe(true)
        expect(yield* fs.exists(active)).toBe(true)
      })
    ))
})
