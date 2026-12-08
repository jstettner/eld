import * as Sdk from "@eld/sdk/Extension"
import { Effect, type FileSystem, Option, type Path, Predicate, Schema, type Scope } from "effect"
import type * as FileError from "./FileError.ts"
import type { Home } from "./Home.ts"
import type * as Pi from "./Pi.ts"
import type * as Settings from "./Settings/Settings.ts"
import type * as Kind from "./Signal/Kind.ts"
import * as SignalFiles from "./Signal/SignalFiles.ts"
import type * as Thread from "./Thread/Thread.ts"

export { ExtensionError, isSensor, Name, packageConfig, runtime, sensor, sensorStorage } from "@eld/sdk/Extension"

export type { Sensing } from "@eld/sdk/Extension"

const TypeId = "~eld/Extension"

export const Channel = Schema.NonEmptyString.pipe(Schema.brand("ExtensionChannel"))

export type Channel = typeof Channel.Type

export const Recipient = Schema.NonEmptyString.pipe(Schema.brand("Recipient"))

export type Recipient = typeof Recipient.Type

export interface Notes {
  readonly note: (thread: Thread.Name, text: Thread.Text) => Effect.Effect<void, FileError.FileError>
}

export class NoGroupSession extends Schema.TaggedError<NoGroupSession>()("NoGroupSession", {
  extension: Sdk.Name
}) {
  override get message(): string {
    return `${this.extension} received a group message, but its listener in eld.json has no groupSession`
  }
}

export interface Eld extends Notes, Sdk.Sensing {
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

export interface Extension {
  readonly [TypeId]: typeof TypeId
  readonly name: Sdk.Name
  readonly channel: Option.Option<Channel>
  readonly run: (
    config: Settings.ExtensionConfig,
    eld: Eld
  ) => Effect.Effect<void, Sdk.ExtensionError, Sdk.Requirements | Scope.Scope>
  readonly send: (
    config: Settings.ExtensionConfig,
    notes: Notes,
    to: Option.Option<Recipient>,
    text: Thread.Text
  ) => Effect.Effect<void, Sdk.ExtensionError, Sdk.Requirements>
  readonly redact: (config: Settings.ExtensionConfig) => Effect.Effect<Settings.ExtensionConfig, Sdk.ExtensionError>
}

export const isExtension = (value: unknown): value is Extension =>
  Predicate.hasProperty(value, TypeId) && value[TypeId] === TypeId

export const make = <C, I>(spec: {
  readonly name: string
  readonly channel?: string
  readonly config: Schema.Codec<C, I>
  readonly run: (config: C, eld: Eld) => Effect.Effect<void, unknown, Sdk.Requirements | Scope.Scope>
  readonly send: (
    config: C,
    notes: Notes,
    to: Option.Option<Recipient>,
    text: Thread.Text
  ) => Effect.Effect<void, unknown, Sdk.Requirements>
}): Extension => {
  const name = Sdk.Name.make(spec.name)
  const { configOf, failed, redact } = Sdk.configured(name, spec.config)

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

export const signals = Effect.fn("Extension.signals")(function*(extension: Sdk.Name) {
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path | Home>()
  const own = (kind: Kind.Kind) => kind.startsWith(`${extension}/`)

  const emit: Sdk.Sensing["emit"] = (draft) =>
    own(draft.kind)
      ? SignalFiles.emit(draft).pipe(Effect.provide(context))
      : Effect.fail(new Sdk.ForeignKind({ extension, kind: draft.kind }))

  const cancel: Sdk.Sensing["cancel"] = (kind, key) =>
    own(kind)
      ? SignalFiles.cancel(kind, key).pipe(Effect.provide(context))
      : Effect.fail(new Sdk.ForeignKind({ extension, kind }))

  return { emit, cancel }
})
