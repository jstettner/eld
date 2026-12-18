import { Clock, Effect, FileSystem, Path, Schema } from "effect"
import * as FileError from "./FileError.ts"
import type { Directory } from "./Paths.ts"
import * as Time from "./Time.ts"

const FILE = "own-writes.jsonl"

export const make = <Id extends string, Act extends string>(spec: {
  readonly id: Schema.Codec<Id, string>
  readonly action: Schema.Codec<Act, string>
}) => {
  const Write = Schema.Struct({
    id: spec.id,
    action: spec.action,
    at: Time.EpochMillis
  }).annotate({ identifier: "OwnWrite" })

  const Line = Schema.fromJsonString(Write)

  const record = Effect.fn("OwnWrites.record")(function*(
    storage: Directory,
    id: Id,
    action: Act,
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

  const all = Effect.fn("OwnWrites.all")(function*(storage: Directory) {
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

  const recordAround = <A, E>(
    storage: Directory,
    id: Id,
    action: Act,
    run: Effect.Effect<A, E>,
    idOf: (value: A) => Id
  ) =>
    Effect.gen(function*() {
      const at = Time.EpochMillis.make(yield* Clock.currentTimeMillis)

      yield* record(storage, id, action, at)

      const result = yield* run
      const after = idOf(result)

      if (after !== id) yield* record(storage, after, action, at)

      return result
    })

  return { Write, record, all, recordAround }
}
