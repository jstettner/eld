import { Clock, Effect, FileSystem, Option, Path } from "effect"
import { Time } from "eld"
import * as FileError from "eld/FileError"
import * as Stamp from "./Stamp.ts"
import { vaultOf } from "./Vault.ts"

const two = (n: number) => String(n).padStart(2, "0")

const stampOf = (at: Date) =>
  Stamp.Stamp.make(
    `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`
  )

export interface Before {
  readonly at: Time.EpochMillis
  readonly notes: ReadonlySet<string>
}

const notesIn = Effect.fn("NoteStamps.notesIn")(function*(vault: string) {
  const fs = yield* FileSystem.FileSystem

  if (!(yield* fs.exists(vault).pipe(Effect.orElseSucceed(() => false)))) return []

  const files = yield* fs.readDirectory(vault, { recursive: true }).pipe(Effect.mapError(FileError.unreadable(vault)))

  return files.filter((file) => file.endsWith(".md") && !file.split("/").some((part) => part.startsWith(".")))
})

export const before = Effect.fn("NoteStamps.before")(function*() {
  const vault = yield* vaultOf
  const at = Time.EpochMillis.make(yield* Clock.currentTimeMillis)
  const taken: Before = { at, notes: new Set(yield* notesIn(vault)) }

  return taken
})

export const correct = Effect.fn("NoteStamps.correct")(function*(start: Before) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const vault = yield* vaultOf
  const to = Time.EpochMillis.make(yield* Clock.currentTimeMillis)
  const created = (yield* notesIn(vault)).filter((file) => !start.notes.has(file))

  const fixed = yield* Effect.forEach(created, (file) =>
    Effect.gen(function*() {
      const full = path.join(vault, file)
      const info = yield* fs.stat(full).pipe(Effect.mapError(FileError.unreadable(full)))
      const born = Option.getOrElse(Option.orElse(info.birthtime, () => info.mtime), () => new Date(to))

      const text = yield* fs.readFileString(full).pipe(Effect.mapError(FileError.unreadable(full)))

      return yield* Option.match(Stamp.correct(text, stampOf(born), { from: start.at, to }), {
        onNone: () => Effect.succeed(false),
        onSome: (corrected) =>
          fs.writeFileString(full, corrected).pipe(Effect.mapError(FileError.unwritable(full)), Effect.as(true))
      })
    }))

  return fixed.filter(Boolean).length
})
