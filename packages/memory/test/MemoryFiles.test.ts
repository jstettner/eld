import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import { Home } from "eld/Home"
import { Directory, File } from "eld/Paths"
import * as Memory from "../src/Memory.ts"
import * as MemoryFiles from "../src/MemoryFiles.ts"

const withHome = <A, E>(effect: Effect.Effect<A, E, Home | FileSystem.FileSystem | Path.Path>) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const root = yield* fs.makeTempDirectoryScoped()

    const home = Home.of({
      root: Directory.make(root),
      settings: File.make(path.join(root, "eld.json")),
      secrets: File.make(path.join(root, "secrets.json")),
      jobs: Directory.make(path.join(root, "jobs")),
      state: File.make(path.join(root, "state.json")),
      signals: Directory.make(path.join(root, "signals")),
      calibration: Directory.make(path.join(root, "calibration")),
      sessions: Directory.make(path.join(root, "sessions")),
      runs: Directory.make(path.join(root, "runs")),
      socket: File.make(path.join(root, "eld.sock")),
      cwd: Directory.make(root)
    })

    return yield* effect.pipe(Effect.provideService(Home, home))
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

const add = (content: string) => Memory.Operation.cases.Add.make({ content: Memory.Entry.make(content) })

describe("MemoryFiles", () => {
  it.live("starts empty and keeps what's saved", () =>
    withHome(Effect.gen(function*() {
      expect(yield* MemoryFiles.read("user")).toEqual([])

      yield* MemoryFiles.update("user", [add("Jack is CTO")])

      expect(yield* MemoryFiles.read("user")).toEqual(["Jack is CTO"])
      expect(yield* MemoryFiles.read("memory")).toEqual([])
    })))

  it.live("leaves the file as it was when a change is refused", () =>
    withHome(Effect.gen(function*() {
      yield* MemoryFiles.update("memory", [add("keep me")])

      const error = yield* MemoryFiles.update("memory", [add("x".repeat(3000))]).pipe(Effect.flip)

      expect(error._tag).toBe("MemoryError")
      expect(yield* MemoryFiles.read("memory")).toEqual(["keep me"])
    })))

  it.live("loses no change when sessions write at the same time", () =>
    withHome(Effect.gen(function*() {
      yield* Effect.all(
        Array.from({ length: 8 }, (_, index) => MemoryFiles.update("memory", [add(`fact ${index}`)])),
        { concurrency: "unbounded" }
      )

      expect((yield* MemoryFiles.read("memory")).toSorted()).toEqual(
        Array.from({ length: 8 }, (_, index) => `fact ${index}`).toSorted()
      )
    })))

  it.live("breaks a lock left behind by a crashed session", () =>
    withHome(Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const home = yield* Home
      const lock = path.join(home.root, "memory", ".lock")

      yield* fs.makeDirectory(lock, { recursive: true })
      yield* fs.utimes(lock, new Date(0), new Date(0))
      yield* MemoryFiles.update("memory", [add("after a crash")])

      expect(yield* MemoryFiles.read("memory")).toEqual(["after a crash"])
    })))
})
