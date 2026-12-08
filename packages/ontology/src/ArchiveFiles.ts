import { Clock, DateTime, Effect, FileSystem, Option, Path } from "effect"
import { Time } from "eld"
import * as FileError from "eld/FileError"
import type { Directory } from "eld/Paths"
import * as Archive from "./Archive.ts"
import * as Note from "./Note.ts"
import { vaultOf } from "./Vault.ts"

const TASKS = "tasks"

const ARCHIVE = "archive/tasks"

const candidatesOf = Effect.fn("ArchiveFiles.candidatesOf")(function*(vault: Directory) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directory = path.join(vault, TASKS)

  if (!(yield* fs.exists(directory).pipe(Effect.orElseSucceed(() => false)))) return []

  const files = yield* fs.readDirectory(directory).pipe(Effect.mapError(FileError.unreadable(directory)))

  const read = yield* Effect.forEach(
    files.filter((file) => file.endsWith(".md")).toSorted(),
    (file) => {
      const full = path.join(directory, file)

      return fs.stat(full).pipe(
        Effect.flatMap((info) => {
          if (info.type !== "File" || Option.isNone(info.mtime)) {
            return Effect.succeed<ReadonlyArray<Archive.Candidate>>([])
          }

          const modified = Time.EpochMillis.make(info.mtime.value.getTime())

          return fs.readFileString(full).pipe(
            Effect.map((text): ReadonlyArray<Archive.Candidate> => [{
              note: {
                path: Note.Path.make(`${TASKS}/${file}`),
                text: Note.Text.make(text)
              },
              modified
            }])
          )
        }),
        Effect.orElseSucceed((): ReadonlyArray<Archive.Candidate> => [])
      )
    }
  )

  return read.flat()
})

const existingArchived = Effect.fn("ArchiveFiles.existingArchived")(function*(vault: Directory) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directory = path.join(vault, ARCHIVE)

  if (!(yield* fs.exists(directory).pipe(Effect.orElseSucceed(() => false)))) return new Set<Note.Path>()

  const entries = yield* fs.readDirectory(directory, { recursive: true }).pipe(
    Effect.mapError(FileError.unreadable(directory))
  )

  return new Set(
    entries.filter((entry) => entry.endsWith(".md")).map((entry) => Note.Path.make(`${ARCHIVE}/${entry}`))
  )
})

export const sync = Effect.fn("ArchiveFiles.sync")(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const vault = yield* vaultOf
  const now = Time.EpochMillis.make(yield* Clock.currentTimeMillis)
  const zone = DateTime.zoneMakeLocal()
  const candidates = yield* candidatesOf(vault)
  const existing = yield* existingArchived(vault)
  const moves = Archive.plan(candidates, existing, now, zone)

  const applied = yield* Effect.forEach(moves, (move) => {
    const source = path.join(vault, move.from)
    const target = path.join(vault, move.to)

    return Effect.gen(function*() {
      if (yield* fs.exists(target).pipe(Effect.orElseSucceed(() => true))) return []

      if (!(yield* fs.exists(source).pipe(Effect.orElseSucceed(() => false)))) return []

      yield* fs.makeDirectory(path.dirname(target), { recursive: true }).pipe(
        Effect.andThen(fs.rename(source, target)),
        Effect.mapError(FileError.unwritable(target))
      )

      return [move]
    }).pipe(Effect.orElseSucceed((): ReadonlyArray<Archive.Move> => []))
  })

  return applied.flat()
})
