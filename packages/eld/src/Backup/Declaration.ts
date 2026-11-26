import { Effect, FileSystem, Option, Path, Schema } from "effect"
import { Directory } from "../Paths.ts"

export const Name = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]*$/)).pipe(Schema.brand("BackupName"))

export type Name = typeof Name.Type

const Within = Schema.NonEmptyString.pipe(Schema.brand("BackupPath"))

const Declaration = Schema.Struct({ name: Name, path: Within }).annotate({ identifier: "BackupDeclaration" })

const PackageName = Schema.String.pipe(Schema.brand("PackageName"))

const PackageFile = Schema.Struct({
  name: Schema.optional(PackageName),
  eld: Schema.optional(Schema.Struct({ backup: Schema.optional(Schema.Array(Declaration)) }))
})

const decodePackage = Schema.decodeUnknownOption(Schema.fromJsonString(PackageFile))

const Owned = Schema.Struct({ package: Name, name: Name, path: Directory }).annotate({
  identifier: "BackupOwned"
})

type Owned = typeof Owned.Type

const shortName = (name: string): Option.Option<Name> =>
  Schema.decodeUnknownOption(Name)(name.split("/").at(-1)?.toLowerCase())

const packageFileOf = Effect.fn("Declaration.packageFileOf")(function*(from: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  let directory = from

  while (true) {
    const candidate = path.join(directory, "package.json")

    if (yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false))) return Option.some(candidate)

    const parent = path.dirname(directory)

    if (parent === directory) return Option.none<string>()

    directory = parent
  }
})

const declaredIn = Effect.fn("Declaration.declaredIn")(function*(file: string, accountHome: Directory) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const text = yield* fs.readFileString(file).pipe(Effect.option)
  const parsed = Option.flatMap(text, decodePackage)
  const name = Option.flatMap(parsed, (each) => Option.flatMap(Option.fromNullishOr(each.name), shortName))

  if (Option.isNone(parsed) || Option.isNone(name)) return []

  return (parsed.value.eld?.backup ?? []).map((each): Owned => ({
    package: name.value,
    name: each.name,
    path: Directory.make(path.resolve(accountHome, each.path))
  }))
})

export const find = Effect.fn("Declaration.find")(function*(paths: ReadonlyArray<string>, accountHome: Directory) {
  const path = yield* Path.Path
  const files = yield* Effect.forEach(paths, (each) => packageFileOf(path.dirname(path.resolve(each))))
  const unique = Array.from(new Set(files.flatMap(Option.toArray)))
  const owned = (yield* Effect.forEach(unique, (file) => declaredIn(file, accountHome))).flat()

  return owned.filter((each, index) =>
    owned.findIndex((other) => other.package === each.package && other.name === each.name) === index
  )
})
