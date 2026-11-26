import { Effect, FileSystem, Path, Schema } from "effect"
import { userInfo } from "node:os"
import * as FileError from "../FileError.ts"
import { Home } from "../Home.ts"
import * as Listeners from "../Listeners.ts"
import { Directory } from "../Paths.ts"
import * as Settings from "../Settings/Settings.ts"
import * as SettingsFile from "../Settings/SettingsFile.ts"
import * as BackupError from "./BackupError.ts"
import * as Declaration from "./Declaration.ts"
import * as Redaction from "./Redaction.ts"
import * as Run from "./Run.ts"

const Account = Schema.String.pipe(Schema.brand("AccountName"))

const Within = Schema.String.pipe(Schema.brand("BackupPath"))

export const Extra = Schema.Struct({
  package: Declaration.Name,
  name: Declaration.Name,
  path: Within,
  history: Schema.Boolean.pipe(Schema.brand("BackupHasHistory"))
}).annotate({ identifier: "BackupExtra" })

export type Extra = typeof Extra.Type

export const Manifest = Schema.Struct({
  version: Schema.Literal(1),
  account: Account,
  extras: Schema.Array(Extra)
}).annotate({ identifier: "BackupManifest" })

export type Manifest = typeof Manifest.Type

const MANIFEST = "manifest.json"

const HOME = "home"

const PI = "pi"

export const EXTRA = "extra"

const PI_FILES = ["APPEND_SYSTEM.md", "models.json", "settings.json"]

const LEFT_OUT = new Set(["eld.log", "eld.sock", "secrets.json", "eld.json"])

const writing = (file: string) => Effect.mapError(FileError.unwritable(file))

const manifestJson = Schema.fromJsonString(Manifest)

const encodeManifest = Schema.encodeEffect(manifestJson)

const decodeManifest = Schema.decodeUnknownEffect(manifestJson)

const parsedJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json))

const withoutSecrets = Effect.fn("Archive.withoutSecrets")(function*(written: string, settings: Settings.Settings) {
  const raw = yield* parsedJson(written).pipe(Effect.orDie)
  const seen = yield* parsedJson(JSON.stringify(yield* redacted(settings))).pipe(Effect.orDie)

  return JSON.stringify(Redaction.redact(raw, seen), null, 2)
})

export const bundleOf = (extra: Extra) => `${extra.package}/${extra.name}.bundle`

const listedPaths = (settings: Settings.Settings, root: Directory, resolve: (...parts: Array<string>) => string) => [
  ...Object.values(settings.sessions).flatMap((session) => {
    const resolved = Settings.under(session, root)

    return [...resolved.extensions, ...resolved.skills]
  }),
  ...settings.listeners.map((listener) => resolve(root, listener.module))
]

const redacted = Effect.fn("Archive.redacted")(function*(settings: Settings.Settings) {
  const listeners = yield* Effect.forEach(settings.listeners, (listener) =>
    Listeners.load(listener).pipe(
      Effect.flatMap((extension) => extension.redact(listener.config)),
      Effect.map((config) => ({ ...listener, config }))
    ))

  return { ...settings, listeners }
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
  yield* Effect.forEach(PI_FILES, (file) =>
    Effect.gen(function*() {
      const from = path.join(agentDir, file)

      if (yield* fs.exists(from).pipe(Effect.orElseSucceed(() => false))) {
        yield* fs.copy(from, into(PI, file)).pipe(writing(into(PI, file)))
      }
    }))

  const owned = yield* Declaration.find(listedPaths(settings, home.root, path.resolve), home.cwd)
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
        path: Within.make(path.relative(home.cwd, each.path)),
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

  const manifest: Manifest = { version: 1, account: Account.make(userInfo().username), extras }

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

  yield* fs.makeDirectory(agentDir, { recursive: true }).pipe(Effect.mapError(FileError.unwritable(agentDir)))
  yield* Effect.forEach(PI_FILES, (file) =>
    Effect.gen(function*() {
      const source = path.join(from, PI, file)

      if (yield* exists(source)) {
        yield* fs.copy(source, path.join(agentDir, file), { overwrite: true }).pipe(
          Effect.mapError(FileError.unwritable(path.join(agentDir, file)))
        )
      }
    }))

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

  return manifest
})
