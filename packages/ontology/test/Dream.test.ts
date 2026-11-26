import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import { Home } from "eld/Home"
import { Directory, File } from "eld/Paths"
import { execFileSync } from "node:child_process"
import * as Dream from "../src/Dream.ts"

const sh = (cwd: string, ...args: ReadonlyArray<string>) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim()

const withVault = <A, E>(effect: (vault: string) => Effect.Effect<A, E, Home | NodeServices.NodeServices>) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const user = yield* fs.makeTempDirectoryScoped()
    const vault = path.join(user, "ontology")

    yield* fs.makeDirectory(path.join(vault, "people"), { recursive: true })
    yield* fs.writeFileString(path.join(vault, "people", "Jeffrey Lee.md"), "# Jeffrey Lee\n\nAdvisor.\n")
    sh(vault, "init", "-q", "-b", "main")
    sh(vault, "config", "user.name", "eld")
    sh(vault, "config", "user.email", "eld@localhost")
    sh(vault, "add", "-A")
    sh(vault, "commit", "-q", "-m", "vault: start")

    const root = path.join(user, ".eld")

    const home = Home.of({
      root: Directory.make(root),
      settings: File.make(path.join(root, "eld.json")),
      secrets: File.make(path.join(root, "secrets.json")),
      jobs: Directory.make(path.join(root, "jobs")),
      state: File.make(path.join(root, "state.json")),
      sessions: Directory.make(path.join(root, "sessions")),
      runs: Directory.make(path.join(root, "runs")),
      socket: File.make(path.join(root, "eld.sock")),
      cwd: Directory.make(user)
    })

    return yield* effect(vault).pipe(Effect.provideService(Home, home))
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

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
