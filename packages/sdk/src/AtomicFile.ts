import { Effect, FileSystem, Option, Path, Schema } from "effect"
import * as FileError from "./FileError.ts"
import type { File } from "./Paths.ts"

const Mode = Schema.Int.pipe(Schema.brand("FileMode"))

type Mode = typeof Mode.Type

const PRIVATE = Mode.make(0o600)

const stage = Effect.fn("AtomicFile.stage")(
  function*(target: File, text: string, mode: Option.Option<Mode>) {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const parent = path.dirname(target)

    yield* fs.makeDirectory(parent, { recursive: true }).pipe(Effect.mapError(FileError.unwritable(parent)))

    const staged = yield* fs.makeTempFileScoped({
      directory: parent,
      prefix: `.${path.basename(target)}.`,
      suffix: ".tmp"
    }).pipe(Effect.mapError(FileError.unwritable(target)))

    const restrict = Option.match(mode, {
      onNone: () => Effect.void,
      onSome: (bits) => fs.chmod(staged, bits)
    })

    yield* restrict.pipe(
      Effect.andThen(fs.writeFileString(staged, text)),
      Effect.andThen(fs.rename(staged, target)),
      Effect.mapError(FileError.unwritable(target))
    )
  },
  Effect.scoped
)

export const writeString = (target: File, text: string) => stage(target, text, Option.none())

const writeJsonWith = <A, I>(schema: Schema.Codec<A, I>, mode: Option.Option<Mode>) => {
  const encode = Schema.encodeEffect(Schema.fromJsonString(schema))

  return Effect.fn("AtomicFile.writeJson")(function*(target: File, value: A) {
    yield* stage(target, yield* encode(value).pipe(Effect.orDie), mode)
  })
}

export const writeJson = <A, I>(schema: Schema.Codec<A, I>) => writeJsonWith(schema, Option.none())

export const writePrivateJson = <A, I>(schema: Schema.Codec<A, I>) => writeJsonWith(schema, Option.some(PRIVATE))
