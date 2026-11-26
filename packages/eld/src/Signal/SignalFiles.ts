import { Clock, Effect, FileSystem, Option, Path, Schema, Struct } from "effect"
import { createHash, randomUUID } from "node:crypto"
import * as FileError from "../FileError.ts"
import { Home } from "../Home.ts"
import * as Time from "../Time.ts"
import type * as Kind from "./Kind.ts"
import * as Signal from "./Signal.ts"

export const Draft = Signal.Signal.mapFields(Struct.omit(["id"])).annotate({ identifier: "SignalDraft" })

export type Draft = typeof Draft.Type

const Json = Schema.fromJsonString(Signal.Signal)

const decode = Schema.decodeEffect(Json)

const encode = Schema.encodeEffect(Json)

const SUFFIX = ".json"

const keyed = (kind: Kind.Kind, key: Signal.Key): string =>
  `${kind.replace("/", ".")}.${createHash("sha256").update(key).digest("hex").slice(0, 32)}${SUFFIX}`

const nameOf = (signal: Signal.Signal): string =>
  signal.key === undefined ? `${signal.id}${SUFFIX}` : keyed(signal.kind, signal.key)

const directory = Effect.fn("SignalFiles.directory")(function*() {
  const fs = yield* FileSystem.FileSystem
  const home = yield* Home

  yield* fs.makeDirectory(home.signals, { recursive: true }).pipe(Effect.mapError(FileError.unwritable(home.signals)))

  return home.signals
})

export const emit = Effect.fn("SignalFiles.emit")(function*(draft: Draft) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const into = yield* directory()
  const emitted = Time.EpochMillis.make(yield* Clock.currentTimeMillis)
  const signal: Signal.Signal = { ...draft, id: Signal.Id.make(`${emitted}-${randomUUID()}`) }
  const target = path.join(into, nameOf(signal))
  const staged = `${target}.${randomUUID()}.tmp`

  yield* fs.writeFileString(staged, yield* encode(signal).pipe(Effect.orDie)).pipe(
    Effect.andThen(fs.rename(staged, target)),
    Effect.mapError(FileError.unwritable(target))
  )

  return signal
})

export const cancel = Effect.fn("SignalFiles.cancel")(function*(kind: Kind.Kind, key: Signal.Key) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* Home
  const target = path.join(home.signals, keyed(kind, key))

  yield* fs.remove(target, { force: true }).pipe(Effect.mapError(FileError.unwritable(target)))
})

const readOne = Effect.fn("SignalFiles.readOne")(function*(file: string) {
  const fs = yield* FileSystem.FileSystem
  const text = yield* fs.readFileString(file).pipe(Effect.option)

  return yield* Option.match(text, {
    onNone: () => Effect.succeed(Option.none<Signal.Signal>()),
    onSome: (each) => decode(each).pipe(Effect.orDie, Effect.asSome)
  })
})

export const all = Effect.fn("SignalFiles.all")(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* Home

  if (!(yield* fs.exists(home.signals).pipe(Effect.orElseSucceed(() => false)))) return []

  const files = yield* fs.readDirectory(home.signals).pipe(Effect.mapError(FileError.unreadable(home.signals)))

  const read = yield* Effect.forEach(
    files.filter((file) => file.endsWith(SUFFIX)).toSorted(),
    (file) => readOne(path.join(home.signals, file))
  )

  return read.flatMap(Option.toArray)
})

export const remove = Effect.fn("SignalFiles.remove")(function*(signals: ReadonlyArray<Signal.Signal>) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* Home

  yield* Effect.forEach(signals, (signal) =>
    Effect.gen(function*() {
      const target = path.join(home.signals, nameOf(signal))
      const current = yield* readOne(target)

      if (Option.exists(current, (each) => each.id === signal.id)) {
        yield* fs.remove(target, { force: true }).pipe(Effect.mapError(FileError.unwritable(target)))
      }
    }))
})
