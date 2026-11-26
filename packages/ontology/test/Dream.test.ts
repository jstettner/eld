import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem } from "effect"
import * as Dream from "../src/Dream.ts"
import { sh, withVault } from "./vault.ts"

describe("Dream", () => {
  it.live("commits live edits before the dream, so they're in its baseline", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem

        yield* fs.writeFileString(`${vault}/people/Jeffrey Lee.md`, "# Jeffrey Lee\n\nAdvisor at Northwind.\n")

        const { run } = yield* Dream.start()

        expect(sh(vault, "status", "--porcelain")).toBe("")
        expect(yield* fs.readFileString(`${run.worktree}/people/Jeffrey Lee.md`)).toContain("Northwind")
      })
    ))

  it.live("hands over an overview of every note", () =>
    withVault(() =>
      Effect.gen(function*() {
        const { overview } = yield* Dream.start()

        expect(overview).toContain("people/Jeffrey Lee.md")
      })
    ))

  it.live("saves the dream's edits as a patch and leaves the live vault as it was", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const { run } = yield* Dream.start()

        yield* fs.writeFileString(`${run.worktree}/people/Jeffrey Lee.md`, "# Jeffrey Lee\n\nAdvisor; consolidated.\n")

        const finished = yield* Dream.finish(run)

        expect(finished.files).toEqual(["people/Jeffrey Lee.md"])
        expect(yield* fs.readFileString(finished.patch)).toContain("+Advisor; consolidated.")
        expect(yield* fs.readFileString(`${vault}/people/Jeffrey Lee.md`)).toBe("# Jeffrey Lee\n\nAdvisor.\n")
        expect(yield* fs.exists(run.worktree)).toBe(false)
        expect(sh(vault, "branch", "--list", `dream/${run.id}`)).toContain(run.id)
      })
    ))

  it.live("applies cleanly to the live vault after review", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const { run } = yield* Dream.start()

        yield* fs.writeFileString(`${run.worktree}/people/Jeffrey Lee.md`, "# Jeffrey Lee\n\nAdvisor; consolidated.\n")

        const finished = yield* Dream.finish(run)

        sh(vault, "apply", "--check", finished.patch)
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
