import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import * as Dream from "../src/Dream.ts"
import { sh, withVault } from "./vault.ts"

describe("Dream", () => {
  it.live("commits live edits before the dream, so they're in its baseline", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem

        yield* fs.writeFileString(`${vault}/people/Ben Hollis.md`, "# Ben Hollis\n\nAccountant at Hollis & Grant.\n")

        const { run } = yield* Dream.start()

        expect(sh(vault, "status", "--porcelain")).toBe("")
        expect(yield* fs.readFileString(`${run.worktree}/people/Ben Hollis.md`)).toContain("Hollis")
      })
    ))

  it.live("hands over an overview of every note", () =>
    withVault(() =>
      Effect.gen(function*() {
        const { overview } = yield* Dream.start()

        expect(overview).toContain("people/Ben Hollis.md")
      })
    ))

  it.live("saves the dream's edits as a patch and leaves the live vault as it was", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const { run } = yield* Dream.start()

        yield* fs.writeFileString(`${run.worktree}/people/Ben Hollis.md`, "# Ben Hollis\n\nAdvisor; consolidated.\n")

        const finished = yield* Dream.finish(run)

        expect(finished.files).toEqual(["people/Ben Hollis.md"])
        expect(yield* fs.readFileString(finished.patch)).toContain("+Advisor; consolidated.")
        expect(yield* fs.readFileString(`${vault}/people/Ben Hollis.md`)).toBe("# Ben Hollis\n\nAccountant.\n")
        expect(yield* fs.exists(run.worktree)).toBe(false)
        expect(sh(vault, "branch", "--list", `dream/${run.id}`)).toContain(run.id)
      })
    ))

  it.live("applies cleanly to the live vault after review", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const { run } = yield* Dream.start()

        yield* fs.writeFileString(`${run.worktree}/people/Ben Hollis.md`, "# Ben Hollis\n\nAdvisor; consolidated.\n")

        const finished = yield* Dream.finish(run)

        sh(vault, "apply", "--check", finished.patch)
      })
    ))

  it.live("prunes older dream folders and branches once a new dream finishes", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const prior = "2026-11-25-080000"

        sh(vault, "branch", `dream/${prior}`)

        const { run } = yield* Dream.start()
        const priorDir = path.join(path.dirname(run.directory), prior)

        yield* fs.makeDirectory(priorDir, { recursive: true })
        yield* fs.writeFileString(path.join(priorDir, "report.md"), "old report\n")

        expect(yield* fs.exists(priorDir)).toBe(true)

        const finished = yield* Dream.finish(run)

        expect(yield* fs.exists(priorDir)).toBe(false)
        expect(yield* fs.exists(finished.patch)).toBe(true)
        expect(sh(vault, "branch", "--list", `dream/${prior}`)).toBe("")
        expect(sh(vault, "branch", "--list", `dream/${run.id}`)).toContain(run.id)
      })
    ))

  it.live("refuses a vault that isn't a git repository", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem

        yield* fs.remove(`${vault}/.git`, { recursive: true })

        const error = yield* Dream.start().pipe(Effect.flip)

        expect(error.reason._tag).toBe("NotAVault")
      })
    ))
})
