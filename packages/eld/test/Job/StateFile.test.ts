import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Fiber, FileSystem, Latch, Path } from "effect"
import { State } from "eld"
import { Home } from "eld/Home"
import * as StateFile from "eld/Job/StateFile"
import { Directory, File } from "eld/Paths"

const testHome = Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* fs.makeTempDirectoryScoped()

  return Home.of({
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
})

describe("StateFile.write", () => {
  it.effect("doesn't lose its staged file when two writes overlap", () =>
    Effect.gen(function*() {
      const real = yield* FileSystem.FileSystem
      const home = yield* testHome
      const paused = yield* Latch.make(false)
      const release = yield* Latch.make(false)
      let first = true

      const racing = FileSystem.FileSystem.of({
        ...real,
        rename: Effect.fnUntraced(function*(from, to) {
          if (first) {
            first = false
            yield* paused.open
            yield* release.await
          }

          return yield* real.rename(from, to)
        })
      })

      const writer = yield* StateFile.write(State.empty).pipe(
        Effect.provideService(Home, home),
        Effect.provideService(FileSystem.FileSystem, racing),
        Effect.forkScoped
      )

      yield* paused.await
      yield* StateFile.write(State.empty).pipe(
        Effect.provideService(Home, home),
        Effect.provideService(FileSystem.FileSystem, racing)
      )
      yield* release.open
      yield* Fiber.join(writer)

      expect(yield* StateFile.read().pipe(Effect.provideService(Home, home))).toEqual(State.empty)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
