import { Effect, Schema, SchemaTransformation } from "effect"
import { Job, Settings } from "eld"

export const Handle = Schema.String.check(Schema.isPattern(/^(\+\d{6,15}|[^\s@]+@[^\s@]+)$/)).pipe(
  Schema.decode(SchemaTransformation.toLowerCase()),
  Schema.brand("Handle")
)

export type Handle = typeof Handle.Type

const ServerUrl = Schema.String.check(Schema.isPattern(/^https?:\/\/[^\s]+$/)).pipe(Schema.brand("ServerUrl"))

export const ShortcutName = Schema.NonEmptyString.pipe(Schema.brand("ShortcutName"))

export type ShortcutName = typeof ShortcutName.Type

const Port = Schema.Int.check(Schema.isBetween({ minimum: 1024, maximum: 65535 })).pipe(Schema.brand("Port"))

const ShowTrace = Schema.Boolean.pipe(Schema.brand("ShowTrace"))

export const Config = Schema.Struct({
  session: Job.SessionName,
  groupSession: Schema.optional(Job.SessionName),
  server: ServerUrl.pipe(Schema.withDecodingDefaultKey(Effect.succeed("http://127.0.0.1:1234"))),
  password: Schema.RedactedFromValue(Schema.NonEmptyString),
  allow: Schema.NonEmptyArray(Handle),
  owner: Handle,
  trusted: Schema.Array(Handle).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  people: Schema.Record(Handle, Settings.PersonName).pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
  port: Port.pipe(Schema.withDecodingDefaultKey(Effect.succeed(8645))),
  shortcut: Schema.optional(ShortcutName),
  trace: ShowTrace.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false)))
}).check(Schema.makeFilter((config) => config.allow.includes(config.owner) || "`owner` must be on `allow`")).annotate({
  identifier: "BlueBubblesConfig"
})

export type Config = typeof Config.Type
