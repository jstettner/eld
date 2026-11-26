import { Clock, Effect, FileSystem, Path, Schema } from "effect"
import * as FileError from "../FileError.ts"
import { Home } from "../Home.ts"
import type * as Job from "../Job/Job.ts"
import { Directory } from "../Paths.ts"
import * as Time from "../Time.ts"
import * as Thread from "./Thread.ts"

const NoteLine = Schema.fromJsonString(Thread.Note)

export const directory = Effect.fn("ThreadFiles.directory")(function*(session: Job.SessionName, thread: Thread.Name) {
  const path = yield* Path.Path
  const home = yield* Home

  return Directory.make(path.join(home.sessions, session, thread))
})

const notesFile = Effect.fn("ThreadFiles.notesFile")(function*(session: Job.SessionName, thread: Thread.Name) {
  const path = yield* Path.Path

  return path.join(yield* directory(session, thread), "notes.jsonl")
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
