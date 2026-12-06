import { Array, Effect, FileSystem, Option, Path, Record, Schema } from "effect"
import { Directory, File } from "../Paths.ts"
import * as Kind from "../Signal/Kind.ts"

export const Name = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]*$/)).pipe(Schema.brand("DeclarationName"))

export type Name = typeof Name.Type

const Within = Schema.NonEmptyString.pipe(Schema.brand("DeclarationPath"))

const Backup = Schema.Struct({ name: Name, path: Within }).annotate({ identifier: "BackupDeclaration" })

const SignalDeclaration = Schema.Struct({ guide: Within }).annotate({ identifier: "SignalDeclaration" })

const PackageName = Schema.NonEmptyString.pipe(Schema.brand("PackageName"))

export const Package = Schema.Struct({ name: PackageName, directory: Directory }).annotate({
  identifier: "DeclarationPackage"
})

export type Package = typeof Package.Type

const PackageFile = Schema.Struct({
  name: Schema.optional(PackageName),
  eld: Schema.optional(Schema.Struct({
    name: Schema.optional(Name),
    backup: Schema.optional(Schema.Array(Backup)),
    signals: Schema.optional(Schema.Record(Name, SignalDeclaration))
  }))
})

type PackageFile = typeof PackageFile.Type

const decodePackage = Schema.decodeUnknownOption(Schema.fromJsonString(PackageFile))

const Owned = Schema.Struct({ package: Name, name: Name, path: Directory }).annotate({
  identifier: "BackupOwned"
})

type Owned = typeof Owned.Type

export const Guide = Schema.Struct({ kind: Kind.Kind, file: File }).annotate({ identifier: "SignalGuide" })

export type Guide = typeof Guide.Type

interface Declared {
  readonly name: Name
  readonly directory: Directory
  readonly file: PackageFile
}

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

const declaredIn = Effect.fn("Declaration.declaredIn")(function*(file: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const text = yield* fs.readFileString(file).pipe(Effect.option)
  const parsed = Option.flatMap(text, decodePackage)

  return Option.flatMap(parsed, (each) =>
    Option.map(
      Option.orElse(
        Option.fromNullishOr(each.eld?.name),
        () => Option.flatMap(Option.fromNullishOr(each.name), shortName)
      ),
      (name): Declared => ({ name, directory: Directory.make(path.dirname(file)), file: each })
    ))
})

const startDirectory = Effect.fn("Declaration.startDirectory")(function*(target: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const resolved = path.resolve(target)
  const info = yield* fs.stat(resolved).pipe(Effect.option)

  return Option.exists(info, (each) => each.type === "Directory") ? resolved : path.dirname(resolved)
})

export const owner = Effect.fn("Declaration.owner")(function*(target: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = yield* packageFileOf(yield* startDirectory(target))

  if (Option.isNone(file)) return Option.none<Package>()

  const text = yield* fs.readFileString(file.value).pipe(Effect.option)
  const parsed = Option.flatMap(text, decodePackage)

  return Option.flatMap(parsed, (each) =>
    Option.map(
      Option.fromNullishOr(each.name),
      (name): Package => ({ name, directory: Directory.make(path.dirname(file.value)) })
    ))
})

const declared = Effect.fn("Declaration.declared")(function*(paths: ReadonlyArray<string>) {
  const path = yield* Path.Path
  const files = yield* Effect.forEach(paths, (each) => packageFileOf(path.dirname(path.resolve(each))))
  const unique = Array.dedupe(Array.getSomes(files))
  const each = yield* Effect.forEach(unique, declaredIn)

  return Array.dedupeWith(Array.getSomes(each), (one, other) => one.name === other.name)
})

export const backups = Effect.fn("Declaration.backups")(function*(
  paths: ReadonlyArray<string>,
  accountHome: Directory
) {
  const path = yield* Path.Path

  return (yield* declared(paths)).flatMap((each) =>
    (each.file.eld?.backup ?? []).map((backup): Owned => ({
      package: each.name,
      name: backup.name,
      path: Directory.make(path.resolve(accountHome, backup.path))
    }))
  )
})

export const guides = Effect.fn("Declaration.guides")(function*(paths: ReadonlyArray<string>) {
  const path = yield* Path.Path

  return (yield* declared(paths)).flatMap((each) =>
    Record.toEntries(each.file.eld?.signals ?? {}).map(([name, signal]): Guide => ({
      kind: Kind.Kind.make(`${each.name}/${name}`),
      file: File.make(path.resolve(each.directory, signal.guide))
    }))
  )
})
