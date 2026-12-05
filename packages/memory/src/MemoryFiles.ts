import { Clock, Effect, FileSystem, Option, Path, Schedule } from "effect"
import * as FileError from "eld/FileError"
import { Home } from "eld/Home"
import { Directory } from "eld/Paths"
import * as Memory from "./Memory.ts"

const STALE_LOCK_MS = 30_000

const globalDirectory = Effect.gen(function*() {
  const path = yield* Path.Path
  const home = yield* Home

  return Directory.make(path.join(home.root, "memory"))
})

const fileAt = (dir: Directory, target: Memory.Target) =>
  Effect.gen(function*() {
    const path = yield* Path.Path

    return path.join(dir, Memory.file(target))
  })

export const readAt = Effect.fn("MemoryFiles.readAt")(function*(dir: Directory, target: Memory.Target) {
  const fs = yield* FileSystem.FileSystem
  const file = yield* fileAt(dir, target)

  if (!(yield* fs.exists(file).pipe(Effect.mapError(FileError.unreadable(file))))) return []

  return Memory.parse(yield* fs.readFileString(file).pipe(Effect.mapError(FileError.unreadable(file))))
})

export const read = Effect.fn("MemoryFiles.read")(function*(target: Memory.PersonalTarget) {
  return yield* readAt(yield* globalDirectory, target)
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

const locked = <A, E, R>(dir: Directory, effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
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

export const updateAt = Effect.fn("MemoryFiles.updateAt")(function*(
  dir: Directory,
  target: Memory.Target,
  operations: ReadonlyArray<Memory.Operation>
) {
  const fs = yield* FileSystem.FileSystem
  const file = yield* fileAt(dir, target)

  return yield* locked(
    dir,
    Effect.gen(function*() {
      const next = yield* Effect.fromResult(Memory.apply(target, yield* readAt(dir, target), operations))
      const staged = `${file}.tmp`

      yield* fs.writeFileString(staged, Memory.render(next)).pipe(
        Effect.andThen(fs.rename(staged, file)),
        Effect.mapError(FileError.unwritable(file))
      )

      return next
    })
  )
})

export const update = Effect.fn("MemoryFiles.update")(function*(
  target: Memory.PersonalTarget,
  operations: ReadonlyArray<Memory.Operation>
) {
  return yield* updateAt(yield* globalDirectory, target, operations)
})
