import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem } from "effect"
import * as Vault from "../src/Vault.ts"
import { sh, withVault } from "./vault.ts"

describe("Vault.beforeRun", () => {
  it.live("commits the live tree's edits so a run starts from a recorded vault", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem

        yield* fs.writeFileString(`${vault}/people/Ben Hollis.md`, "# Ben Hollis\n\nAccountant at Hollis & Grant.\n")
        yield* Vault.beforeRun()

        expect(sh(vault, "status", "--porcelain")).toBe("")
        expect(sh(vault, "log", "-1", "--format=%s")).toBe("vault: live tree before a run")
        expect(sh(vault, "show", "HEAD:people/Ben Hollis.md")).toContain("Hollis & Grant")
      })
    ))

  it.live("adds no commit when nothing changed", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const before = sh(vault, "rev-parse", "HEAD")

        yield* Vault.beforeRun()

        expect(sh(vault, "rev-parse", "HEAD")).toBe(before)
      })
    ))

  it.live("leaves a vault that isn't a git repository alone", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem

        yield* fs.remove(`${vault}/.git`, { recursive: true })
        yield* fs.writeFileString(`${vault}/people/Ben Hollis.md`, "# Ben Hollis\n\nChanged.\n")
        yield* Vault.beforeRun()

        expect(yield* fs.exists(`${vault}/.git`)).toBe(false)
      })
    ))
})

describe("Vault.afterRun", () => {
  it.live("commits edits made during a run so they are recorded before the next run", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const before = sh(vault, "rev-parse", "HEAD")

        yield* fs.writeFileString(`${vault}/people/Ben Hollis.md`, "# Ben Hollis\n\nAccountant at Hollis & Grant.\n")
        yield* Vault.afterRun()

        expect(sh(vault, "status", "--porcelain")).toBe("")
        expect(sh(vault, "rev-parse", "HEAD")).not.toBe(before)
        expect(sh(vault, "show", "HEAD:people/Ben Hollis.md")).toContain("Hollis & Grant")
      })
    ))

  it.live("adds no commit when nothing changed", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const before = sh(vault, "rev-parse", "HEAD")

        yield* Vault.afterRun()

        expect(sh(vault, "rev-parse", "HEAD")).toBe(before)
      })
    ))

  it.live("leaves a vault that isn't a git repository alone", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem

        yield* fs.remove(`${vault}/.git`, { recursive: true })
        yield* fs.writeFileString(`${vault}/people/Ben Hollis.md`, "# Ben Hollis\n\nChanged.\n")
        yield* Vault.afterRun()

        expect(yield* fs.exists(`${vault}/.git`)).toBe(false)
      })
    ))
})
