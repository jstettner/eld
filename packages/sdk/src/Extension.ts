import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import type { NodeServices } from "@effect/platform-node"
import {
  type Context,
  Effect,
  FileSystem,
  Layer,
  ManagedRuntime,
  Option,
  Path,
  Predicate,
  Result,
  Schema,
  type Scope
} from "effect"
import type { HttpClient } from "effect/http"
import type { Rpc, RpcGroup } from "effect/rpc"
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

const RpcTag = Schema.NonEmptyString.pipe(Schema.brand("ExtensionRpcTag"))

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

export class ForeignRpc extends Schema.TaggedError<ForeignRpc>()("ForeignRpc", {
  extension: Name,
  tag: RpcTag
}) {
  override get message(): string {
    return `${this.extension} can only register RPCs prefixed with ${this.extension}/, not ${this.tag}`
  }
}

export interface RpcEntry {
  readonly group: RpcGroup.Any
  readonly tags: ReadonlyArray<typeof RpcTag.Type>
  readonly handlers: Effect.Effect<Context.Context<never>, never, Requirements | Scope.Scope>
}

export const rpcs = <Rpcs extends Rpc.Any>(
  group: RpcGroup.RpcGroup<Rpcs>,
  layer: Layer.Layer<Rpc.ToHandler<Rpcs>, never, Requirements>
): RpcEntry => ({
  group,
  tags: Array.from(group.requests.keys(), (tag) => RpcTag.make(tag)),
  handlers: Layer.build(layer)
})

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
  readonly rpcs: (config: ExtensionConfig) => Effect.Effect<Option.Option<RpcEntry>, ExtensionError | ForeignRpc>
  readonly redact: (config: ExtensionConfig) => Effect.Effect<ExtensionConfig, ExtensionError>
}

export const isSensor = (value: unknown): value is Sensor =>
  Predicate.hasProperty(value, SensorTypeId) && value[SensorTypeId] === SensorTypeId

export const configured = <C, I>(
  name: Name,
  schema: Schema.Codec<C, I>,
  registerRpcs: Option.Option<(config: C) => RpcEntry> = Option.none()
) => {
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

  const rpcsOf = (raw: ExtensionConfig): Effect.Effect<Option.Option<RpcEntry>, ExtensionError | ForeignRpc> =>
    Effect.gen(function*() {
      if (Option.isNone(registerRpcs)) return Option.none()

      const config = yield* configOf(raw)
      const entry = registerRpcs.value(config)
      const foreign = entry.tags.find((tag) => !tag.startsWith(`${name}/`))

      if (foreign !== undefined) return yield* new ForeignRpc({ extension: name, tag: foreign })

      return Option.some(entry)
    })

  const redact = (raw: ExtensionConfig) =>
    Effect.flatMap(
      configOf(raw),
      (config) =>
        Effect.all([serialized(config).pipe(Effect.flatMap(decodeSerialized)), decodeJson(raw)]).pipe(
          Effect.map(([decoded, json]) => ExtensionConfig.make(Redaction.redact(json, decoded))),
          Effect.mapError(failed)
        )
    )

  return { configOf, failed, redact, rpcsOf }
}

export const sensor = <C, I>(spec: {
  readonly name: string
  readonly config: Schema.Codec<C, I>
  readonly run: (config: C, sensing: Sensing) => Effect.Effect<void, unknown, Requirements | Scope.Scope>
  readonly rpcs?: (config: C) => RpcEntry
}): Sensor => {
  const name = Name.make(spec.name)
  const { configOf, failed, redact, rpcsOf } = configured(name, spec.config, Option.fromNullishOr(spec.rpcs))

  return {
    [SensorTypeId]: SensorTypeId,
    name,
    run: (raw, sensing) =>
      Effect.flatMap(configOf(raw), (config) => spec.run(config, sensing).pipe(Effect.mapError(failed))),
    rpcs: rpcsOf,
    redact
  }
}

export const runtime = <R, E>(pi: ExtensionAPI, layer: Layer.Layer<R, E>) => {
  const managed = ManagedRuntime.make(layer)

  pi.on("session_shutdown", () => managed.dispose())

  return managed
}

export const storage = Effect.fn("Extension.storage")(function*(name: Name) {
  const home = yield* Home
  const path = yield* Path.Path

  return Directory.make(path.join(home.root, "packages", name))
})

export const ResourcePath = Schema.NonEmptyString.pipe(Schema.brand("ResourcePath"))

export type ResourcePath = typeof ResourcePath.Type

const PackageEntry = Schema.Struct({
  config: Schema.optional(Schema.Json)
}).annotate({ identifier: "PackageSettingsEntry" })

const SettingsPackages = Schema.fromJsonString(Schema.Struct({
  packages: Schema.optional(Schema.Record(Name, PackageEntry))
})).annotate({ identifier: "SettingsPackages" })

const decodeSettingsPackages = Schema.decodeUnknownOption(SettingsPackages)

const decodeWithSecrets = Effect.fn("Extension.decodeWithSecrets")(function*<C, I>(
  raw: Schema.Json,
  schema: Schema.Codec<C, I>
) {
  const secrets = yield* SecretsFile.read().pipe(Effect.orElseSucceed(() => Secrets.empty))
  const resolved = Secrets.resolve(raw, secrets)
  const input = Result.isSuccess(resolved) ? resolved.success : raw

  return Schema.decodeUnknownOption(schema)(input)
})

export const config = Effect.fn("Extension.config")(function*<C, I>(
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

  const raw = parsed.value.packages?.[name]?.config

  if (raw === undefined) return Option.none<C>()

  return yield* decodeWithSecrets(raw, schema)
})
