import * as Sdk from "@eld/sdk/Extension"
import { Effect, type FileSystem, Option, type Path, Predicate, Schema, type Scope } from "effect"
import type * as FileError from "./FileError.ts"
import type { Home } from "./Home.ts"
import type * as Job from "./Job/Job.ts"
import type * as Pi from "./Pi.ts"
import type * as Settings from "./Settings/Settings.ts"
import type * as Kind from "./Signal/Kind.ts"
import * as SignalFiles from "./Signal/SignalFiles.ts"
import type * as Thread from "./Thread/Thread.ts"

export { config, ExtensionError, isSensor, Name, rpcs, runtime, sensor, storage } from "@eld/sdk/Extension"

export type { RpcEntry, Sensing } from "@eld/sdk/Extension"

const TypeId = "~eld/Extension"

export const Channel = Schema.NonEmptyString.pipe(Schema.brand("ExtensionChannel"))

export type Channel = typeof Channel.Type

export const Recipient = Schema.NonEmptyString.pipe(Schema.brand("Recipient"))

export type Recipient = typeof Recipient.Type

export const SessionIssue = Schema.NonEmptyString.pipe(Schema.brand("ExtensionSessionIssue"))

export type SessionIssue = typeof SessionIssue.Type

export class BadSession extends Schema.TaggedError<BadSession>()("BadSession", {
  extension: Sdk.Name,
  issue: SessionIssue
}) {
  override get message(): string {
    return `${this.extension}: ${this.issue}`
  }
}

interface Turn {
  readonly session: Job.SessionName
  readonly thread: Thread.Name
  readonly message: Thread.Message
  readonly commands: Thread.Commands
  readonly context: Option.Option<Channel>
  readonly onEvent: Option.Option<Thread.TurnObserver>
}

export interface Notes {
  readonly note: (
    session: Job.SessionName,
    thread: Thread.Name,
    text: Thread.Text
  ) => Effect.Effect<void, FileError.FileError>
}

export interface Eld extends Notes, Sdk.Sensing {
  readonly turn: (request: Turn) => Effect.Effect<Thread.Reply, Pi.RunError | FileError.FileError | BadSession>
  readonly steer: (
    session: Job.SessionName,
    thread: Thread.Name,
    message: Thread.Message
  ) => Effect.Effect<Thread.Steered>
  readonly hear: (
    session: Job.SessionName,
    thread: Thread.Name,
    text: Thread.Text
  ) => Effect.Effect<void, FileError.FileError>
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
  readonly rpcs: Sdk.Sensor["rpcs"]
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
  readonly rpcs?: (config: C) => Sdk.RpcEntry
}): Extension => {
  const name = Sdk.Name.make(spec.name)
  const { configOf, failed, redact, rpcsOf } = Sdk.configured(name, spec.config, Option.fromNullishOr(spec.rpcs))

  return {
    [TypeId]: TypeId,
    name,
    channel: Option.map(Option.fromNullishOr(spec.channel), Channel.make),
    run: (raw, eld) => Effect.flatMap(configOf(raw), (config) => spec.run(config, eld).pipe(Effect.mapError(failed))),
    send: (raw, notes, to, text) =>
      Effect.flatMap(configOf(raw), (config) => spec.send(config, notes, to, text).pipe(Effect.mapError(failed))),
    rpcs: rpcsOf,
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
