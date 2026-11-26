import { Clock, Effect, FileSystem, Option, Path, Schedule } from "effect"
import * as FileError from "eld/FileError"
import { Home } from "eld/Home"
import * as Memory from "./Memory.ts"

const STALE_LOCK_MS = 30_000

const directory = Effect.gen(function*() {
  const path = yield* Path.Path
  const home = yield* Home

  return path.join(home.root, "memory")
})

const fileOf = (target: Memory.Target) =>
  Effect.gen(function*() {
    const path = yield* Path.Path

    return path.join(yield* directory, Memory.file(target))
  })

export const read = Effect.fn("MemoryFiles.read")(function*(target: Memory.Target) {
  const fs = yield* FileSystem.FileSystem
  const file = yield* fileOf(target)

  if (!(yield* fs.exists(file).pipe(Effect.mapError(FileError.unreadable(file))))) return []

  return Memory.parse(yield* fs.readFileString(file).pipe(Effect.mapError(FileError.unreadable(file))))
})

const breakIfStale = Effect.fn("MemoryFiles.breakIfStale")(function*(lock: string) {
  const fs = yield* FileSystem.FileSystem
  const now = yield* Clock.currentTimeMillis

  const age = yield* fs.stat(lock).pipe(
    Effect.map((info) => Option.map(info.mtime, (modified) => now - modified.getTime())),
    Effect.orElseSucceed(Option.none<number>)
  )

  if (Option.exists(age, (ms) => ms > STALE_LOCK_MS)) {
    yield* fs.remove(lock, { recursive: true }).pipe(Effect.ignore)
  }
})

const locked = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const dir = yield* directory
    const lock = path.join(dir, ".lock")

    yield* fs.makeDirectory(dir, { recursive: true }).pipe(Effect.mapError(FileError.unwritable(dir)))

    const acquire = fs.makeDirectory(lock).pipe(
      Effect.tapError(() => breakIfStale(lock)),
      Effect.retry({ schedule: Schedule.spaced("50 millis"), times: 200 }),
      Effect.mapError(FileError.unwritable(lock))
    )

    return yield* Effect.acquireUseRelease(acquire, () =>
      effect, () =>
      fs.remove(lock, { recursive: true }).pipe(Effect.ignore))
  })

export const update = Effect.fn("MemoryFiles.update")(function*(
  target: Memory.Target,
  operations: ReadonlyArray<Memory.Operation>
) {
  const fs = yield* FileSystem.FileSystem
  const file = yield* fileOf(target)

  return yield* locked(Effect.gen(function*() {
    const next = yield* Effect.fromResult(Memory.apply(target, yield* read(target), operations))
    const staged = `${file}.tmp`

    yield* fs.writeFileString(staged, Memory.render(next)).pipe(
      Effect.andThen(fs.rename(staged, file)),
      Effect.mapError(FileError.unwritable(file))
    )

    return next
  }))
})
