import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import type { NodeServices } from "@effect/platform-node"
import { Effect, type Layer, ManagedRuntime, Option, Predicate, Schema, type Scope } from "effect"
import type { HttpClient } from "effect/http"
import * as Redaction from "./Backup/Redaction.ts"
import type * as FileError from "./FileError.ts"
import type { Home } from "./Home.ts"
import type { Directory } from "./Paths.ts"
import type * as Pi from "./Pi.ts"
import * as Settings from "./Settings/Settings.ts"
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

export interface Eld extends Notes {
  readonly turn: (
    thread: Thread.Name,
    text: Thread.Text
  ) => Effect.Effect<Thread.Reply, Pi.RunError | FileError.FileError>
  readonly storage: Directory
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
    config: Settings.ListenerConfig,
    eld: Eld
  ) => Effect.Effect<void, ExtensionError, Requirements | Scope.Scope>
  readonly send: (
    config: Settings.ListenerConfig,
    notes: Notes,
    to: Option.Option<Recipient>,
    text: Thread.Text
  ) => Effect.Effect<void, ExtensionError, Requirements>
  readonly redact: (config: Settings.ListenerConfig) => Effect.Effect<Settings.ListenerConfig, ExtensionError>
}

export const isExtension = (value: unknown): value is Extension =>
  Predicate.hasProperty(value, TypeId) && value[TypeId] === TypeId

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
  const decode = Schema.decodeUnknownEffect(spec.config)

  const configOf = (raw: Settings.ListenerConfig) =>
    decode(raw).pipe(
      Effect.mapError((error) =>
        new ExtensionError({ extension: name, reason: new BadConfig({ issue: Issue.make(error.message) }) })
      )
    )

  const failed = (cause: unknown) => new ExtensionError({ extension: name, reason: new Failed({ cause }) })

  const decodeJson = Schema.decodeUnknownEffect(Schema.Json)

  const decodeSerialized = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json))

  const serialized = (config: C) => Effect.try({ try: () => JSON.stringify(config), catch: failed })

  return {
    [TypeId]: TypeId,
    name,
    channel: Option.map(Option.fromNullishOr(spec.channel), Channel.make),
    run: (raw, eld) => Effect.flatMap(configOf(raw), (config) => spec.run(config, eld).pipe(Effect.mapError(failed))),
    send: (raw, notes, to, text) =>
      Effect.flatMap(configOf(raw), (config) => spec.send(config, notes, to, text).pipe(Effect.mapError(failed))),
    redact: (raw) =>
      Effect.flatMap(
        configOf(raw),
        (config) =>
          Effect.all([serialized(config).pipe(Effect.flatMap(decodeSerialized)), decodeJson(raw)]).pipe(
            Effect.map(([decoded, json]) => Settings.ListenerConfig.make(Redaction.redact(json, decoded))),
            Effect.mapError(failed)
          )
      )
  }
}

export const runtime = <R, E>(pi: ExtensionAPI, layer: Layer.Layer<R, E>) => {
  const managed = ManagedRuntime.make(layer)

  pi.on("session_shutdown", () => managed.dispose())

  return managed
}
