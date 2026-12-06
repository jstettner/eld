import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import type { NodeServices } from "@effect/platform-node"
import {
  Effect,
  type FileSystem,
  type Layer,
  ManagedRuntime,
  Option,
  type Path,
  Predicate,
  Schema,
  type Scope
} from "effect"
import type { HttpClient } from "effect/http"
import * as Redaction from "./Backup/Redaction.ts"
import type * as FileError from "./FileError.ts"
import type { Home } from "./Home.ts"
import type { Directory } from "./Paths.ts"
import type * as Pi from "./Pi.ts"
import * as Settings from "./Settings/Settings.ts"
import * as Kind from "./Signal/Kind.ts"
import type * as Signal from "./Signal/Signal.ts"
import * as SignalFiles from "./Signal/SignalFiles.ts"
import type * as Thread from "./Thread/Thread.ts"

const TypeId = "~eld/Extension"

export const Name = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]*$/)).pipe(Schema.brand("ExtensionName"))

export type Name = typeof Name.Type

export const Channel = Schema.NonEmptyString.pipe(Schema.brand("ExtensionChannel"))

export type Channel = typeof Channel.Type

export const Recipient = Schema.NonEmptyString.pipe(Schema.brand("Recipient"))

export type Recipient = typeof Recipient.Type

export type Requirements = NodeServices.NodeServices | HttpClient.HttpClient | Home

export interface Notes {
  readonly note: (thread: Thread.Name, text: Thread.Text) => Effect.Effect<void, FileError.FileError>
}

class ForeignKind extends Schema.TaggedError<ForeignKind>()("ForeignKind", {
  extension: Name,
  kind: Kind.Kind
}) {
  override get message(): string {
    return `${this.extension} can only emit signals named ${this.extension}/<name>, not ${this.kind}`
  }
}

export interface Sensing {
  readonly storage: Directory
  readonly emit: (draft: SignalFiles.Draft) => Effect.Effect<Signal.Signal, FileError.FileError | ForeignKind>
  readonly cancel: (kind: Kind.Kind, key: Signal.Key) => Effect.Effect<void, FileError.FileError | ForeignKind>
}

export class NoGroupSession extends Schema.TaggedError<NoGroupSession>()("NoGroupSession", {
  extension: Name
}) {
  override get message(): string {
    return `${this.extension} received a group message, but its listener in eld.json has no groupSession`
  }
}

export interface Eld extends Notes, Sensing {
  readonly turn: (
    thread: Thread.Name,
    message: Thread.Message,
    onEvent: Option.Option<Thread.TurnObserver>
  ) => Effect.Effect<Thread.Reply, Pi.RunError | FileError.FileError>
  readonly steer: (thread: Thread.Name, message: Thread.Message) => Effect.Effect<Thread.Steered>
  readonly groupTurn: (
    request: Thread.GroupTurn,
    onEvent: Option.Option<Thread.TurnObserver>
  ) => Effect.Effect<Thread.Reply, Pi.RunError | FileError.FileError | NoGroupSession>
  readonly groupSteer: (thread: Thread.Name, message: Thread.Message) => Effect.Effect<Thread.Steered>
  readonly hear: (thread: Thread.Name, text: Thread.Text) => Effect.Effect<void, FileError.FileError>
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

export interface Extension {
  readonly [TypeId]: typeof TypeId
  readonly name: Name
  readonly channel: Option.Option<Channel>
  readonly run: (
    config: Settings.ExtensionConfig,
    eld: Eld
  ) => Effect.Effect<void, ExtensionError, Requirements | Scope.Scope>
  readonly send: (
    config: Settings.ExtensionConfig,
    notes: Notes,
    to: Option.Option<Recipient>,
    text: Thread.Text
  ) => Effect.Effect<void, ExtensionError, Requirements>
  readonly redact: (config: Settings.ExtensionConfig) => Effect.Effect<Settings.ExtensionConfig, ExtensionError>
}

export const isExtension = (value: unknown): value is Extension =>
  Predicate.hasProperty(value, TypeId) && value[TypeId] === TypeId

const SensorTypeId = "~eld/Sensor"

export interface Sensor {
  readonly [SensorTypeId]: typeof SensorTypeId
  readonly name: Name
  readonly run: (
    config: Settings.ExtensionConfig,
    sensing: Sensing
  ) => Effect.Effect<void, ExtensionError, Requirements | Scope.Scope>
  readonly redact: (config: Settings.ExtensionConfig) => Effect.Effect<Settings.ExtensionConfig, ExtensionError>
}

export const isSensor = (value: unknown): value is Sensor =>
  Predicate.hasProperty(value, SensorTypeId) && value[SensorTypeId] === SensorTypeId

const configured = <C, I>(name: Name, schema: Schema.Codec<C, I>) => {
  const decode = Schema.decodeUnknownEffect(schema)
  const decodeJson = Schema.decodeUnknownEffect(Schema.Json)
  const decodeSerialized = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json))
  const failed = (cause: unknown) => new ExtensionError({ extension: name, reason: new Failed({ cause }) })
  const serialized = (config: C) => Effect.try({ try: () => JSON.stringify(config), catch: failed })

  const configOf = (raw: Settings.ExtensionConfig) =>
    decode(raw).pipe(
      Effect.mapError((error) =>
        new ExtensionError({ extension: name, reason: new BadConfig({ issue: Issue.make(error.message) }) })
      )
    )

  const redact = (raw: Settings.ExtensionConfig) =>
    Effect.flatMap(
      configOf(raw),
      (config) =>
        Effect.all([serialized(config).pipe(Effect.flatMap(decodeSerialized)), decodeJson(raw)]).pipe(
          Effect.map(([decoded, json]) => Settings.ExtensionConfig.make(Redaction.redact(json, decoded))),
          Effect.mapError(failed)
        )
    )

  return { configOf, failed, redact }
}

export const make = <C, I>(spec: {
  readonly name: string
  readonly channel?: string
  readonly config: Schema.Codec<C, I>
  readonly run: (config: C, eld: Eld) => Effect.Effect<void, unknown, Requirements | Scope.Scope>
  readonly send: (
    config: C,
    notes: Notes,
    to: Option.Option<Recipient>,
    text: Thread.Text
  ) => Effect.Effect<void, unknown, Requirements>
}): Extension => {
  const name = Name.make(spec.name)
  const { configOf, failed, redact } = configured(name, spec.config)

  return {
    [TypeId]: TypeId,
    name,
    channel: Option.map(Option.fromNullishOr(spec.channel), Channel.make),
    run: (raw, eld) => Effect.flatMap(configOf(raw), (config) => spec.run(config, eld).pipe(Effect.mapError(failed))),
    send: (raw, notes, to, text) =>
      Effect.flatMap(configOf(raw), (config) => spec.send(config, notes, to, text).pipe(Effect.mapError(failed))),
    redact
  }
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

export const signals = Effect.fn("Extension.signals")(function*(extension: Name) {
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path | Home>()
  const own = (kind: Kind.Kind) => kind.startsWith(`${extension}/`)

  const emit: Sensing["emit"] = (draft) =>
    own(draft.kind)
      ? SignalFiles.emit(draft).pipe(Effect.provide(context))
      : Effect.fail(new ForeignKind({ extension, kind: draft.kind }))

  const cancel: Sensing["cancel"] = (kind, key) =>
    own(kind)
      ? SignalFiles.cancel(kind, key).pipe(Effect.provide(context))
      : Effect.fail(new ForeignKind({ extension, kind }))

  return { emit, cancel }
})

export const runtime = <R, E>(pi: ExtensionAPI, layer: Layer.Layer<R, E>) => {
  const managed = ManagedRuntime.make(layer)

  pi.on("session_shutdown", () => managed.dispose())

  return managed
}
