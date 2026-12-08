import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import type { NodeServices } from "@effect/platform-node"
import {
  Effect,
  FileSystem,
  type Layer,
  ManagedRuntime,
  Option,
  Path,
  Predicate,
  Result,
  Schema,
  type Scope
} from "effect"
import type { HttpClient } from "effect/http"
import * as FileError from "./FileError.ts"
import { Home } from "./Home.ts"
import { Directory } from "./Paths.ts"
import * as Redaction from "./Redaction.ts"
import * as Secrets from "./Secrets/Secrets.ts"
import * as SecretsFile from "./Secrets/SecretsFile.ts"
import * as Kind from "./Signal/Kind.ts"
import type * as Signal from "./Signal/Signal.ts"

export const Name = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]*$/)).pipe(Schema.brand("ExtensionName"))

export type Name = typeof Name.Type

export const ExtensionConfig = Schema.Unknown.pipe(Schema.brand("ExtensionConfig"))

export type ExtensionConfig = typeof ExtensionConfig.Type

export type Requirements = NodeServices.NodeServices | HttpClient.HttpClient | Home

export class ForeignKind extends Schema.TaggedError<ForeignKind>()("ForeignKind", {
  extension: Name,
  kind: Kind.Kind
}) {
  override get message(): string {
    return `${this.extension} can only emit signals named ${this.extension}/<name>, not ${this.kind}`
  }
}

export interface Sensing {
  readonly storage: Directory
  readonly emit: (draft: Signal.Draft) => Effect.Effect<Signal.Signal, FileError.FileError | ForeignKind>
  readonly cancel: (kind: Kind.Kind, key: Signal.Key) => Effect.Effect<void, FileError.FileError | ForeignKind>
}

const Issue = Schema.String.pipe(Schema.brand("ConfigIssue"))

class BadConfig extends Schema.TaggedError<BadConfig>()("BadConfig", { issue: Issue }) {
  override get message(): string {
    return `its config is invalid: ${this.issue}`
  }
}

class Failed extends Schema.TaggedError<Failed>()("Failed", { cause: Schema.Defect() }) {
  override get message(): string {
    return `it failed: ${String(this.cause)}`
  }
}

export class ExtensionError extends Schema.TaggedError<ExtensionError>()("ExtensionError", {
  extension: Name,
  reason: Schema.Union([BadConfig, Failed])
}) {
  override get message(): string {
    return `${this.extension} stopped: ${this.reason.message}`
  }
}

const SensorTypeId = "~eld/Sensor"

export interface Sensor {
  readonly [SensorTypeId]: typeof SensorTypeId
  readonly name: Name
  readonly run: (
    config: ExtensionConfig,
    sensing: Sensing
  ) => Effect.Effect<void, ExtensionError, Requirements | Scope.Scope>
  readonly redact: (config: ExtensionConfig) => Effect.Effect<ExtensionConfig, ExtensionError>
}

export const isSensor = (value: unknown): value is Sensor =>
  Predicate.hasProperty(value, SensorTypeId) && value[SensorTypeId] === SensorTypeId

export const configured = <C, I>(name: Name, schema: Schema.Codec<C, I>) => {
  const decode = Schema.decodeUnknownEffect(schema)
  const decodeJson = Schema.decodeUnknownEffect(Schema.Json)
  const decodeSerialized = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json))
  const failed = (cause: unknown) => new ExtensionError({ extension: name, reason: new Failed({ cause }) })
  const serialized = (config: C) => Effect.try({ try: () => JSON.stringify(config), catch: failed })

  const configOf = (raw: ExtensionConfig) =>
    decode(raw).pipe(
      Effect.mapError((error) =>
        new ExtensionError({ extension: name, reason: new BadConfig({ issue: Issue.make(error.message) }) })
      )
    )

  const redact = (raw: ExtensionConfig) =>
    Effect.flatMap(
      configOf(raw),
      (config) =>
        Effect.all([serialized(config).pipe(Effect.flatMap(decodeSerialized)), decodeJson(raw)]).pipe(
          Effect.map(([decoded, json]) => ExtensionConfig.make(Redaction.redact(json, decoded))),
          Effect.mapError(failed)
        )
    )

  return { configOf, failed, redact }
}

export const sensor = <C, I>(spec: {
  readonly name: string
  readonly config: Schema.Codec<C, I>
  readonly run: (config: C, sensing: Sensing) => Effect.Effect<void, unknown, Requirements | Scope.Scope>
}): Sensor => {
  const name = Name.make(spec.name)
  const { configOf, failed, redact } = configured(name, spec.config)

  return {
    [SensorTypeId]: SensorTypeId,
    name,
    run: (raw, sensing) =>
      Effect.flatMap(configOf(raw), (config) => spec.run(config, sensing).pipe(Effect.mapError(failed))),
    redact
  }
}

export const runtime = <R, E>(pi: ExtensionAPI, layer: Layer.Layer<R, E>) => {
  const managed = ManagedRuntime.make(layer)

  pi.on("session_shutdown", () => managed.dispose())

  return managed
}

export const sensorStorage = Effect.fn("Extension.sensorStorage")(function*(name: Name) {
  const home = yield* Home
  const path = yield* Path.Path

  return Directory.make(path.join(home.root, "sensors", name))
})

export const ResourcePath = Schema.NonEmptyString.pipe(Schema.brand("ResourcePath"))

export type ResourcePath = typeof ResourcePath.Type

const SensorEntry = Schema.Struct({
  module: ResourcePath,
  config: Schema.optional(Schema.Json)
}).annotate({ identifier: "SensorSettingsEntry" })

const SettingsSensors = Schema.fromJsonString(Schema.Struct({
  sensors: Schema.optional(Schema.Array(SensorEntry))
})).annotate({ identifier: "SettingsSensors" })

const decodeSettingsSensors = Schema.decodeUnknownOption(SettingsSensors)

const SettingsPackages = Schema.fromJsonString(Schema.Struct({
  packages: Schema.optional(Schema.Record(Name, Schema.Json))
})).annotate({ identifier: "SettingsPackages" })

const decodeSettingsPackages = Schema.decodeUnknownOption(SettingsPackages)

const isWithin = (path: Path.Path, candidate: string, root: Directory): boolean => {
  const relative = path.relative(root, candidate)

  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
}

const decodeWithSecrets = Effect.fn("Extension.decodeWithSecrets")(function*<C, I>(
  raw: Schema.Json,
  schema: Schema.Codec<C, I>
) {
  const secrets = yield* SecretsFile.read().pipe(Effect.orElseSucceed(() => Secrets.empty))
  const resolved = Secrets.resolve(raw, secrets)
  const input = Result.isSuccess(resolved) ? resolved.success : raw

  return Schema.decodeUnknownOption(schema)(input)
})

export const sensorConfig = Effect.fn("Extension.sensorConfig")(function*<C, I>(
  packageRoot: Directory,
  schema: Schema.Codec<C, I>
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* Home

  if (!(yield* fs.exists(home.settings).pipe(Effect.mapError(FileError.unreadable(home.settings))))) {
    return Option.none<C>()
  }

  const text = yield* fs.readFileString(home.settings).pipe(Effect.mapError(FileError.unreadable(home.settings)))
  const parsed = decodeSettingsSensors(text)

  if (Option.isNone(parsed)) return Option.none<C>()

  const matching = (parsed.value.sensors ?? []).find((entry) =>
    isWithin(path, path.resolve(home.root, entry.module), packageRoot)
  )

  if (matching === undefined || matching.config === undefined) return Option.none<C>()

  return yield* decodeWithSecrets(matching.config, schema)
})

export const packageConfig = Effect.fn("Extension.packageConfig")(function*<C, I>(
  name: Name,
  schema: Schema.Codec<C, I>
) {
  const fs = yield* FileSystem.FileSystem
  const home = yield* Home

  if (!(yield* fs.exists(home.settings).pipe(Effect.mapError(FileError.unreadable(home.settings))))) {
    return Option.none<C>()
  }

  const text = yield* fs.readFileString(home.settings).pipe(Effect.mapError(FileError.unreadable(home.settings)))
  const parsed = decodeSettingsPackages(text)

  if (Option.isNone(parsed)) return Option.none<C>()

  const entry = parsed.value.packages?.[name]

  if (entry === undefined) return Option.none<C>()

  return yield* decodeWithSecrets(entry, schema)
})
