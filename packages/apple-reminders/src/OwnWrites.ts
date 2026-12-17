import { Effect, FileSystem, Path, Schema } from "effect"
import { Time } from "eld"
import * as FileError from "eld/FileError"
import type { Directory } from "eld/Paths"
import * as Wire from "./Wire.ts"

export const Action = Schema.Literals(["added", "updated", "completed"])

export type Action = typeof Action.Type

export const Write = Schema.Struct({
  id: Wire.ReminderId,
  action: Action,
  at: Time.EpochMillis
}).annotate({ identifier: "AppleRemindersOwnWrite" })

export type Write = typeof Write.Type

const Line = Schema.fromJsonString(Write)

const FILE = "own-writes.jsonl"

export const record = Effect.fn("OwnWrites.record")(function*(
  storage: Directory,
  id: Wire.ReminderId,
  action: Action,
  at: Time.EpochMillis
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const target = path.join(storage, FILE)
  const line = `${yield* Schema.encodeEffect(Line)({ id, action, at }).pipe(Effect.orDie)}\n`

  yield* fs.makeDirectory(storage, { recursive: true }).pipe(
    Effect.andThen(fs.writeFileString(target, line, { flag: "a" })),
    Effect.mapError(FileError.unwritable(target))
  )
})

export const all = Effect.fn("OwnWrites.all")(function*(storage: Directory) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const target = path.join(storage, FILE)

  if (!(yield* fs.exists(target).pipe(Effect.orElseSucceed(() => false)))) return []

  const text = yield* fs.readFileString(target).pipe(Effect.mapError(FileError.unreadable(target)))

  return yield* Effect.forEach(
    text.split("\n").filter((line) => line !== ""),
    (line) => Schema.decodeEffect(Line)(line).pipe(Effect.orDie)
  )
})
