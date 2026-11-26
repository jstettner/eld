import { Effect, FileSystem, Option, Path, Schema } from "effect"
import { Time } from "eld"
import * as FileError from "eld/FileError"
import type { Directory } from "eld/Paths"

const FILE = "seen.json"

const DAY = 24 * 60 * 60 * 1000

export const Seen = Schema.Struct({ after: Time.EpochMillis }).annotate({ identifier: "BlueBubblesSeen" })

export type Seen = typeof Seen.Type

export const CatchUp = Schema.TaggedUnion({
  First: {},
  From: { after: Time.EpochMillis, skipBefore: Time.EpochMillis }
})

export type CatchUp = typeof CatchUp.Type

export const plan = (seen: Option.Option<Seen>, now: Time.EpochMillis): CatchUp =>
  Option.match(seen, {
    onNone: () => CatchUp.cases.First.make({}),
    onSome: ({ after }) => CatchUp.cases.From.make({ after, skipBefore: Time.EpochMillis.make(now - DAY) })
  })

const json = Schema.fromJsonString(Seen)

export const read = Effect.fn("Seen.read")(function*(storage: Directory) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  return yield* fs.readFileString(path.join(storage, FILE)).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(json)),
    Effect.option
  )
})

export const write = Effect.fn("Seen.write")(function*(storage: Directory, seen: Seen) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = path.join(storage, FILE)

  yield* fs.writeFileString(`${file}.next`, yield* Schema.encodeEffect(json)(seen).pipe(Effect.orDie)).pipe(
    Effect.andThen(fs.rename(`${file}.next`, file)),
    Effect.mapError(FileError.unwritable(file))
  )
})
