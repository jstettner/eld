import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem } from "effect"
import * as NoteStamps from "../src/NoteStamps.ts"
import { withVault } from "./vault.ts"

const note = (created: string) => `---\ncreated: ${created}\naliases: []\n---\nTags:\n\n# Note\n`

describe("NoteStamps.correct", () => {
  it.live("fixes the created time of notes made during the run, and only those", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem

        yield* fs.writeFileString(`${vault}/people/Old Friend.md`, note("2025-03-02 10:00"))

        const start = yield* NoteStamps.before()

        yield* fs.writeFileString(`${vault}/people/Old Friend.md`, note("2025-03-02 10:00"))
        yield* fs.writeFileString(`${vault}/people/New Person.md`, note("2020-01-01 09:00"))

        const fixed = yield* NoteStamps.correct(start)

        expect(fixed).toBe(1)
        expect(yield* fs.readFileString(`${vault}/people/Old Friend.md`)).toBe(note("2025-03-02 10:00"))
        expect(yield* fs.readFileString(`${vault}/people/New Person.md`)).not.toContain("2020-01-01")
      })
    ))
})
