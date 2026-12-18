import { Array, Effect, FileSystem, Option, Path, Schema } from "effect"
import { Name } from "eld/Package/Declaration"
import { Directory, File } from "eld/Paths"

const Within = Schema.NonEmptyString.pipe(Schema.brand("BackupDeclarationPath"))

const Backup = Schema.Struct({ name: Name, path: Within }).annotate({ identifier: "BackupDeclaration" })

const PackageName = Schema.NonEmptyString.pipe(Schema.brand("BackupPackageName"))

const PackageFile = Schema.Struct({
  name: Schema.optional(PackageName),
  eld: Schema.optional(Schema.Struct({
    name: Schema.optional(Name),
    backup: Schema.optional(Schema.Array(Backup))
  }))
})

type PackageFile = typeof PackageFile.Type

const decodePackage = Schema.decodeUnknownOption(Schema.fromJsonString(PackageFile))

const Owned = Schema.Struct({ package: Name, name: Name, path: Directory }).annotate({
  identifier: "BackupOwned"
})

type Owned = typeof Owned.Type

interface Declared {
  readonly name: Name
  readonly file: PackageFile
}

const shortName = (name: string): Option.Option<Name> =>
  Schema.decodeUnknownOption(Name)(name.split("/").at(-1)?.toLowerCase())

const packageFileOf = Effect.fn("BackupDeclaration.packageFileOf")(function*(from: Directory) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  let directory = from

  while (true) {
    const candidate = File.make(path.join(directory, "package.json"))

    if (yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false))) return Option.some(candidate)

    const parent = path.dirname(directory)

    if (parent === directory) return Option.none<File>()

    directory = Directory.make(parent)
  }
})

const declaredIn = Effect.fn("BackupDeclaration.declaredIn")(function*(file: File) {
  const fs = yield* FileSystem.FileSystem
  const text = yield* fs.readFileString(file).pipe(Effect.option)
  const parsed = Option.flatMap(text, decodePackage)

  return Option.flatMap(parsed, (each) =>
    Option.map(
      Option.orElse(
        Option.fromNullishOr(each.eld?.name),
        () => Option.flatMap(Option.fromNullishOr(each.name), shortName)
      ),
      (name): Declared => ({ name, file: each })
    ))
})

export const backups = Effect.fn("BackupDeclaration.backups")(function*(
  paths: ReadonlyArray<string>,
  accountHome: Directory
) {
  const path = yield* Path.Path
  const files = yield* Effect.forEach(paths, (each) => packageFileOf(Directory.make(path.dirname(path.resolve(each)))))
  const unique = Array.dedupe(Array.getSomes(files))
  const each = yield* Effect.forEach(unique, declaredIn)
  const found = Array.dedupeWith(Array.getSomes(each), (one, other) => one.name === other.name)

  return found.flatMap((pkg) =>
    (pkg.file.eld?.backup ?? []).map((backup): Owned => ({
      package: pkg.name,
      name: backup.name,
      path: Directory.make(path.resolve(accountHome, backup.path))
    }))
  )
})
