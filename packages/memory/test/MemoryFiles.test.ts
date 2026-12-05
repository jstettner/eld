import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, type Scope } from "effect"
import { Home } from "eld/Home"
import { Directory, File } from "eld/Paths"
import * as Memory from "../src/Memory.ts"
import * as MemoryFiles from "../src/MemoryFiles.ts"

const withHome = <A, E>(effect: Effect.Effect<A, E, Home | FileSystem.FileSystem | Path.Path | Scope.Scope>) =>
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

  it.live("reads and writes group memory inside a workspace directory without touching global memory", () =>
    withHome(Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const workspace = Directory.make(yield* fs.makeTempDirectoryScoped())

      yield* MemoryFiles.update("user", [add("Jack is CTO")])
      yield* MemoryFiles.update("memory", [add("owner personal note")])

      expect(yield* MemoryFiles.readAt(workspace, "group")).toEqual([])

      yield* MemoryFiles.updateAt(workspace, "group", [add("shared chat note")])

      expect(yield* MemoryFiles.readAt(workspace, "group")).toEqual(["shared chat note"])
      expect(yield* MemoryFiles.read("user")).toEqual(["Jack is CTO"])
      expect(yield* MemoryFiles.read("memory")).toEqual(["owner personal note"])
    })))

  it.live("leaves workspace group memory unchanged when a change is refused", () =>
    withHome(Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const workspace = Directory.make(yield* fs.makeTempDirectoryScoped())

      yield* MemoryFiles.updateAt(workspace, "group", [add("keep group note")])

      const overBudget = yield* MemoryFiles.updateAt(workspace, "group", [add("x".repeat(3000))]).pipe(Effect.flip)

      const secret = yield* MemoryFiles.updateAt(
        workspace,
        "group",
        [add("key is sk-live1234567890abcdefghij")]
      ).pipe(Effect.flip)

      expect(overBudget._tag).toBe("MemoryError")
      expect(secret._tag).toBe("MemoryError")
      expect(yield* MemoryFiles.readAt(workspace, "group")).toEqual(["keep group note"])
    })))

  it.live("handles concurrent writes and stale locks in a workspace directory", () =>
    withHome(Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const workspace = Directory.make(yield* fs.makeTempDirectoryScoped())
      const lock = path.join(workspace, ".lock")

      yield* fs.makeDirectory(lock, { recursive: true })
      yield* fs.utimes(lock, new Date(0), new Date(0))

      yield* Effect.all(
        Array.from({ length: 6 }, (_, index) => MemoryFiles.updateAt(workspace, "group", [add(`group fact ${index}`)])),
        { concurrency: "unbounded" }
      )

      expect((yield* MemoryFiles.readAt(workspace, "group")).toSorted()).toEqual(
        Array.from({ length: 6 }, (_, index) => `group fact ${index}`).toSorted()
      )
    })))
})
