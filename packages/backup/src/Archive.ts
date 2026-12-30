import * as Redaction from "@eld/sdk/Redaction"
import { Array, Effect, FileSystem, Path, Record, Result, Schema } from "effect"
import { Extension, Settings } from "eld"
import * as FileError from "eld/FileError"
import { Home } from "eld/Home"
import { Name as DeclarationName } from "eld/Package/Declaration"
import * as Packages from "eld/Packages"
import { Directory } from "eld/Paths"
import * as SettingsFile from "eld/Settings/SettingsFile"
import { userInfo } from "node:os"
import * as BackupError from "./BackupError.ts"
import * as Config from "./Config.ts"
import * as Declaration from "./Declaration.ts"
import * as PiConfig from "./PiConfig.ts"
import * as Run from "./Run.ts"

const Account = Schema.String.pipe(Schema.brand("AccountName"))

export const Extra = Schema.Struct({
  package: DeclarationName,
  name: DeclarationName,
  path: Config.Within,
  history: Schema.Boolean.pipe(Schema.brand("BackupHasHistory"))
}).annotate({ identifier: "BackupExtra" })

export type Extra = typeof Extra.Type

export const Manifest = Schema.Struct({
  version: Schema.Literal(1),
  account: Account,
  extras: Schema.Array(Extra),
  included: Schema.optional(Schema.Array(Config.Within))
}).annotate({ identifier: "BackupManifest" })

export type Manifest = typeof Manifest.Type

const MANIFEST = "manifest.json"

const HOME = "home"

const PI = "pi"

const INCLUDED = "included"

export const EXTRA = "extra"

const LEFT_OUT = new Set(["eld.log", "eld.sock", "secrets.json", "eld.json", "sessions", "runs"])

const BACKUP_NAME = Extension.Name.make("backup")

const redactOwn = Extension.sensor({ name: "backup", config: Config.Config, run: () => Effect.void }).redact

const writing = (file: string) => Effect.mapError(FileError.unwritable(file))

const manifestJson = Schema.fromJsonString(Manifest)

const encodeManifest = Schema.encodeEffect(manifestJson)

const decodeManifest = Schema.decodeUnknownEffect(manifestJson)

const withoutSecrets = Effect.fn("Archive.withoutSecrets")(function*(written: string, settings: Settings.Settings) {
  const seen = yield* redacted(settings)

  return yield* Effect.fromResult(Redaction.redactJson(written, seen)).pipe(Effect.orDie)
})

export const bundleOf = (extra: Extra) => `${extra.package}/${extra.name}.bundle`

const redacted = Effect.fn("Archive.redacted")(function*(settings: Settings.Settings) {
  const packages = yield* Effect.forEach(Record.toEntries(settings.packages), ([name, pkg]) => {
    const next = pkg.module === undefined && name === BACKUP_NAME
      ? redactOwn(pkg.config)
      : Packages.redact(name, pkg)

    return next.pipe(Effect.map((config): readonly [typeof name, Settings.Package] => [name, { ...pkg, config }]))
  })

  return { ...settings, packages: Record.fromEntries(packages) }
})

const copyDirectory: (
  from: string,
  to: string
) => Effect.Effect<void, FileError.FileError, FileSystem.FileSystem | Path.Path> = Effect.fn("Archive.copyDirectory")(
  function*(from: string, to: string) {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const children = yield* fs.readDirectory(from).pipe(Effect.mapError(FileError.unreadable(from)))

    yield* fs.makeDirectory(to, { recursive: true }).pipe(writing(to))
    yield* Effect.forEach(
      children.filter((child) => !PiConfig.isSkippedInDirectory(child)),
      (child) =>
        Effect.gen(function*() {
          const source = path.join(from, child)
          const target = path.join(to, child)
          const info = yield* fs.lstat(source).pipe(Effect.mapError(FileError.unreadable(source)))

          if (info.type === "Directory") {
            yield* copyDirectory(source, target)
          } else {
            yield* fs.copy(source, target).pipe(writing(target))
          }
        })
    )
  }
)

const stageEntry = Effect.fn("Archive.stageEntry")(function*(source: string, target: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const info = yield* fs.lstat(source).pipe(Effect.mapError(FileError.unreadable(source)))

  if (info.type === "Directory") {
    yield* copyDirectory(source, target)
  } else {
    yield* fs.makeDirectory(path.dirname(target), { recursive: true }).pipe(writing(path.dirname(target)))
    yield* fs.copy(source, target).pipe(writing(target))
  }
})

const configuredInclude = Effect.fn("Archive.configuredInclude")(function*(
  settings: Settings.Settings,
  settingsFile: string
) {
  const pkg = settings.packages[BACKUP_NAME]

  if (pkg === undefined) return Array.empty<typeof Config.Within.Type>()

  const decoded = yield* Schema.decodeUnknownEffect(Config.Config)(pkg.config).pipe(
    Effect.mapError((error) => FileError.invalid(settingsFile, error.message))
  )

  return Array.dedupe(decoded.include ?? [])
})

const stageRedactedPiJson = Effect.fn("Archive.stageRedactedPiJson")(function*(
  from: string,
  to: string,
  redact: (written: string) => Result.Result<string, string>
) {
  const fs = yield* FileSystem.FileSystem
  const written = yield* fs.readFileString(from).pipe(Effect.mapError(FileError.unreadable(from)))

  const cleaned = yield* Result.match(redact(written), {
    onSuccess: Effect.succeed,
    onFailure: (issue) => Effect.fail(FileError.invalid(from, issue))
  })

  yield* fs.writeFileString(to, cleaned).pipe(writing(to))
})

export const stage = Effect.fn("Archive.stage")(function*(staging: Directory, agentDir: Directory) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* Home
  const settings = yield* SettingsFile.read()
  const into = (...parts: Array<string>) => path.join(staging, ...parts)

  const entries = yield* fs.readDirectory(home.root).pipe(Effect.mapError(FileError.unreadable(home.root)))

  yield* fs.makeDirectory(into(HOME), { recursive: true }).pipe(writing(into(HOME)))
  yield* Effect.forEach(
    entries.filter((entry) => !LEFT_OUT.has(entry)),
    (entry) => fs.copy(path.join(home.root, entry), into(HOME, entry)).pipe(writing(into(HOME, entry)))
  )

  if (yield* fs.exists(home.settings).pipe(Effect.orElseSucceed(() => false))) {
    const written = yield* fs.readFileString(home.settings).pipe(Effect.mapError(FileError.unreadable(home.settings)))

    yield* fs.writeFileString(into(HOME, "eld.json"), yield* withoutSecrets(written, settings)).pipe(
      writing(into(HOME, "eld.json"))
    )
  }

  yield* fs.makeDirectory(into(PI), { recursive: true }).pipe(writing(into(PI)))
  yield* Effect.forEach(Record.toEntries(PiConfig.entries), ([name, entry]) =>
    Effect.gen(function*() {
      const from = path.join(agentDir, name)

      if (!(yield* fs.exists(from).pipe(Effect.orElseSucceed(() => false)))) return

      const to = into(PI, name)

      yield* PiConfig.Entry.match(entry, {
        File: () => fs.copy(from, to).pipe(writing(to)),
        Directory: () => copyDirectory(from, to),
        Models: () => stageRedactedPiJson(from, to, PiConfig.redactModels),
        Mcp: () => stageRedactedPiJson(from, to, PiConfig.redactMcp)
      })
    }))

  const owned = yield* Declaration.backups(Settings.paths(settings, home.root), home.cwd)
  const present = yield* Effect.filter(owned, (each) => fs.exists(each.path).pipe(Effect.orElseSucceed(() => false)))

  const extras = yield* Effect.forEach(present, (each) =>
    Effect.gen(function*() {
      const target = into(EXTRA, each.package, each.name)
      const history = yield* fs.exists(path.join(each.path, ".git")).pipe(Effect.orElseSucceed(() => false))

      yield* fs.copy(each.path, target).pipe(writing(target))
      yield* fs.remove(path.join(target, ".git"), { recursive: true, force: true }).pipe(writing(target))

      const extra: Extra = {
        package: each.package,
        name: each.name,
        path: Config.Within.make(path.relative(home.cwd, each.path)),
        history: Extra.fields.history.make(history)
      }

      if (history) {
        yield* Run.succeed("git", [
          "-C",
          each.path,
          "bundle",
          "create",
          into(EXTRA, bundleOf(extra)),
          "HEAD",
          "--branches"
        ])
      }

      return extra
    }))

  const requested = yield* configuredInclude(settings, home.settings)

  const included = yield* Effect.filter(
    requested,
    (relative) => fs.exists(path.join(home.cwd, relative)).pipe(Effect.orElseSucceed(() => false))
  )

  yield* Effect.forEach(included, (relative) => stageEntry(path.join(home.cwd, relative), into(INCLUDED, relative)))

  const manifest: Manifest = {
    version: 1,
    account: Account.make(userInfo().username),
    extras,
    included: included.length > 0 ? included : undefined
  }

  yield* fs.writeFileString(into(MANIFEST), yield* encodeManifest(manifest).pipe(Effect.orDie)).pipe(
    writing(into(MANIFEST))
  )

  return manifest
})

const read = Effect.fn("Archive.read")(function*(from: Directory) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  return yield* fs.readFileString(path.join(from, MANIFEST)).pipe(
    Effect.flatMap(decodeManifest),
    Effect.mapError(() => BackupError.notArchive())
  )
})

export const restore = Effect.fn("Archive.restore")(function*(from: Directory, agentDir: Directory) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* Home
  const manifest = yield* read(from)
  const exists = (file: string) => fs.exists(file).pipe(Effect.orElseSucceed(() => false))

  if (yield* exists(home.settings)) return yield* BackupError.notEmpty(home.root)

  yield* fs.copy(path.join(from, HOME), home.root, { overwrite: true }).pipe(
    Effect.mapError(FileError.unwritable(home.root))
  )

  const pi = path.join(from, PI)

  if (yield* exists(pi)) {
    const piEntries = yield* fs.readDirectory(pi).pipe(Effect.mapError(FileError.unreadable(pi)))

    yield* fs.makeDirectory(agentDir, { recursive: true }).pipe(Effect.mapError(FileError.unwritable(agentDir)))
    yield* Effect.forEach(
      piEntries,
      (entry) =>
        fs.copy(path.join(pi, entry), path.join(agentDir, entry), { overwrite: true }).pipe(
          Effect.mapError(FileError.unwritable(path.join(agentDir, entry)))
        )
    )
  }

  yield* Effect.forEach(manifest.extras, (extra) =>
    Effect.gen(function*() {
      const target = path.resolve(home.cwd, extra.path)
      const bundle = path.join(from, EXTRA, bundleOf(extra))

      if (extra.history && (yield* exists(bundle))) {
        if (yield* exists(target)) return yield* BackupError.notEmpty(Directory.make(target))

        yield* Run.succeed("git", ["clone", "-q", bundle, target])
      }

      yield* fs.copy(path.join(from, EXTRA, extra.package, extra.name), target, { overwrite: true }).pipe(
        Effect.mapError(FileError.unwritable(target))
      )
    }))

  yield* Effect.forEach(manifest.included ?? [], (relative) =>
    Effect.gen(function*() {
      const source = path.join(from, INCLUDED, relative)

      if (!(yield* exists(source))) return

      const target = path.resolve(home.cwd, relative)

      yield* fs.makeDirectory(path.dirname(target), { recursive: true }).pipe(
        Effect.mapError(FileError.unwritable(path.dirname(target)))
      )
      yield* fs.copy(source, target, { overwrite: true }).pipe(Effect.mapError(FileError.unwritable(target)))
    }))

  return manifest
})
