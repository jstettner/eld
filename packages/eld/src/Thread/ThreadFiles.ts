import { Clock, Effect, FileSystem, Option, Path, Schema } from "effect"
import * as FileError from "../FileError.ts"
import { Home } from "../Home.ts"
import type * as Job from "../Job/Job.ts"
import { Directory } from "../Paths.ts"
import * as Time from "../Time.ts"
import * as Thread from "./Thread.ts"

const NoteLine = Schema.fromJsonString(Thread.Note)

const NOTES = "notes.jsonl"

export const directory = Effect.fn("ThreadFiles.directory")(function*(session: Job.SessionName, thread: Thread.Name) {
  const path = yield* Path.Path
  const home = yield* Home

  return Directory.make(path.join(home.sessions, session, thread))
})

const notesFile = Effect.fn("ThreadFiles.notesFile")(function*(session: Job.SessionName, thread: Thread.Name) {
  const path = yield* Path.Path

  return path.join(yield* directory(session, thread), NOTES)
})

export const note = Effect.fn("ThreadFiles.note")(function*(
  session: Job.SessionName,
  thread: Thread.Name,
  text: Thread.Text
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = yield* notesFile(session, thread)
  const at = Time.EpochMillis.make(yield* Clock.currentTimeMillis)
  const line = yield* Schema.encodeEffect(NoteLine)({ at, text }).pipe(Effect.orDie)

  yield* fs.makeDirectory(path.dirname(file), { recursive: true }).pipe(
    Effect.andThen(fs.writeFileString(file, `${line}\n`, { flag: "a" })),
    Effect.mapError(FileError.unwritable(file))
  )
})

export const waiting = Effect.fn("ThreadFiles.waiting")(function*(session: Job.SessionName, thread: Thread.Name) {
  const fs = yield* FileSystem.FileSystem
  const file = yield* notesFile(session, thread)

  if (!(yield* fs.exists(file).pipe(Effect.mapError(FileError.unreadable(file))))) return false

  return (yield* fs.readFileString(file).pipe(Effect.mapError(FileError.unreadable(file)))).trim() !== ""
})

export const take = Effect.fn("ThreadFiles.take")(function*(session: Job.SessionName, thread: Thread.Name) {
  const fs = yield* FileSystem.FileSystem
  const file = yield* notesFile(session, thread)

  if (!(yield* fs.exists(file).pipe(Effect.mapError(FileError.unreadable(file))))) return []

  const text = yield* fs.readFileString(file).pipe(Effect.mapError(FileError.unreadable(file)))

  yield* fs.remove(file).pipe(Effect.mapError(FileError.unwritable(file)))

  return yield* Effect.forEach(
    text.split("\n").filter((line) => line !== ""),
    (line) => Schema.decodeEffect(NoteLine)(line).pipe(Effect.orDie)
  )
})

export const retire = Effect.fn("ThreadFiles.retire")(function*(session: Job.SessionName, thread: Thread.Name) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const folder = yield* directory(session, thread)
  const previous = path.join(folder, "previous")

  if (!(yield* fs.exists(folder).pipe(Effect.mapError(FileError.unreadable(folder))))) return

  const files = yield* fs.readDirectory(folder).pipe(Effect.mapError(FileError.unreadable(folder)))
  const conversations = files.filter((file) => file.endsWith(".jsonl") && file !== NOTES)

  yield* fs.makeDirectory(previous, { recursive: true }).pipe(Effect.mapError(FileError.unwritable(previous)))
  yield* Effect.forEach(conversations, (file) =>
    fs.rename(path.join(folder, file), path.join(previous, file)).pipe(
      Effect.mapError(FileError.unwritable(path.join(previous, file)))
    ))
})

const COMPACTED = "compacted.json"

const Compacted = Schema.fromJsonString(Schema.Struct({ at: Time.EpochMillis }))

export const threads = Effect.fn("ThreadFiles.threads")(function*(session: Job.SessionName) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* Home
  const folder = path.join(home.sessions, session)

  if (!(yield* fs.exists(folder).pipe(Effect.mapError(FileError.unreadable(folder))))) return []

  const entries = yield* fs.readDirectory(folder).pipe(Effect.mapError(FileError.unreadable(folder)))

  const folders = yield* Effect.filter(entries, (entry) =>
    fs.stat(path.join(folder, entry)).pipe(
      Effect.map((info) => info.type === "Directory"),
      Effect.orElseSucceed(() => false)
    ))

  return folders.map((each) => Thread.Name.make(each))
})

export const activity = Effect.fn("ThreadFiles.activity")(function*(session: Job.SessionName, thread: Thread.Name) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const folder = yield* directory(session, thread)
  const files = yield* fs.readDirectory(folder).pipe(Effect.mapError(FileError.unreadable(folder)))

  const times = yield* Effect.forEach(
    files.filter((file) => file.endsWith(".jsonl") && file !== NOTES),
    (file) =>
      fs.stat(path.join(folder, file)).pipe(
        Effect.map((info) => Option.map(info.mtime, (date) => Time.EpochMillis.make(date.getTime()))),
        Effect.orElseSucceed(() => Option.none<Time.EpochMillis>())
      )
  )

  const known = times.flatMap(Option.toArray)

  return known.length === 0 ? Option.none<Time.EpochMillis>() : Option.some(Time.EpochMillis.make(Math.max(...known)))
})

export const compactedAt = Effect.fn("ThreadFiles.compactedAt")(function*(
  session: Job.SessionName,
  thread: Thread.Name
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = path.join(yield* directory(session, thread), COMPACTED)

  if (!(yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false)))) return Option.none<Time.EpochMillis>()

  const text = yield* fs.readFileString(file).pipe(Effect.mapError(FileError.unreadable(file)))

  return Option.some((yield* Schema.decodeEffect(Compacted)(text).pipe(Effect.orDie)).at)
})

export const markCompacted = Effect.fn("ThreadFiles.markCompacted")(function*(
  session: Job.SessionName,
  thread: Thread.Name
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = path.join(yield* directory(session, thread), COMPACTED)
  const at = Time.EpochMillis.make(yield* Clock.currentTimeMillis)

  yield* fs.makeDirectory(path.dirname(file), { recursive: true }).pipe(
    Effect.andThen(fs.writeFileString(file, yield* Schema.encodeEffect(Compacted)({ at }).pipe(Effect.orDie))),
    Effect.mapError(FileError.unwritable(file))
  )
})
