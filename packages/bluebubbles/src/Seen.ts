import { Effect, FileSystem, Option, Path, Schema } from "effect"
import { Time } from "eld"
import * as AtomicFile from "eld/AtomicFile"
import { type Directory, File } from "eld/Paths"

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

const writeSeen = AtomicFile.writeJson(Seen)

export const read = Effect.fn("Seen.read")(function*(storage: Directory) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  return yield* fs.readFileString(path.join(storage, FILE)).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(json)),
    Effect.option
  )
})

export const write = Effect.fn("Seen.write")(function*(storage: Directory, seen: Seen) {
  const path = yield* Path.Path

  yield* writeSeen(File.make(path.join(storage, FILE)), seen)
})
