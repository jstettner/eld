import { ExtensionConfig, Name as ExtensionName, ResourcePath } from "@eld/sdk/Extension"
import { Effect, Option, Record, Result, Schema, Struct } from "effect"
import { resolve } from "node:path"
import * as Job from "../Job/Job.ts"
import * as Trigger from "../Job/Trigger.ts"
import type { Directory } from "../Paths.ts"
import * as Time from "../Time.ts"

export { ExtensionConfig, ResourcePath }

const Source = ResourcePath

export const ModelName = Schema.String.check(Schema.isPattern(/^[^/\s]+\/\S+$/)).pipe(Schema.brand("ModelName"))

export type ModelName = typeof ModelName.Type

export const Thinking = Schema.Literals(["off", "minimal", "low", "medium", "high", "xhigh", "max"])

export const ToolName = Schema.NonEmptyString.pipe(Schema.brand("ToolName"))

export type ToolName = typeof ToolName.Type

export const Session = Schema.Struct({
  extensions: Schema.Array(Source).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  skills: Schema.Array(Source).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  model: Schema.optional(ModelName),
  thinking: Schema.optional(Thinking),
  tools: Schema.optional(Schema.Array(ToolName)),
  compactAfterIdle: Schema.optional(Time.Minutes)
}).annotate({ identifier: "Session" })

export type Session = typeof Session.Type

export const Listener = Schema.Struct({
  module: Source,
  session: Job.SessionName,
  groupSession: Schema.optional(Job.SessionName),
  config: ExtensionConfig
}).annotate({ identifier: "Listener" })

export type Listener = typeof Listener.Type

export const Sensor = Schema.Struct({
  module: Source,
  config: ExtensionConfig
}).annotate({ identifier: "Sensor" })

export type Sensor = typeof Sensor.Type

const Remote = Schema.String.check(Schema.isPattern(/^(https:\/\/\S+|\/\S+)$/)).pipe(
  Schema.brand("BackupRemote")
)

type Remote = typeof Remote.Type

export const Backup = Schema.Struct({
  to: Remote,
  token: Schema.optional(Schema.RedactedFromValue(Schema.NonEmptyString)),
  every: Time.Minutes.pipe(Schema.withDecodingDefaultKey(Effect.succeed(Time.Minutes.make(240))))
}).annotate({ identifier: "BackupSettings" })

export type Backup = typeof Backup.Type

export const PersonName = Schema.NonEmptyString.pipe(Schema.brand("PersonName"))

export type PersonName = typeof PersonName.Type

export const Person = Schema.Struct({
  name: Schema.optional(PersonName),
  zone: Schema.optional(Trigger.Zone)
}).annotate({ identifier: "Person" })

export type Person = typeof Person.Type

const PersonSettings = Person.mapFields(Struct.pick(["name"])).annotate({
  identifier: "PersonSettings"
})

export const Settings = Schema.Struct({
  sessions: Schema.Record(Job.SessionName, Session).pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
  listeners: Schema.Array(Listener).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  sensors: Schema.Array(Sensor).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  packages: Schema.Record(ExtensionName, ExtensionConfig).pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
  zone: Schema.optional(Trigger.Zone),
  person: Schema.optional(PersonSettings),
  backup: Schema.optional(Backup)
}).annotate({ identifier: "Settings" })

export type Settings = typeof Settings.Type

export const empty: Settings = { sessions: {}, listeners: [], sensors: [], packages: {} }

export const zoneOf = (settings: Settings): Option.Option<Trigger.Zone> => Option.fromNullishOr(settings.zone)

export const personOf = (settings: Settings): Person => ({ name: settings.person?.name, zone: settings.zone })

const bare: Session = { extensions: [], skills: [] }

export const sessionFor = (settings: Settings, job: Job.Job): Result.Result<Session, string> => {
  if (job.session === undefined) return Result.succeed(bare)

  const name = job.session

  return Record.get(settings.sessions, name).pipe(
    Option.match({
      onNone: () => Result.fail(`eld.json has no session named ${name}`),
      onSome: Result.succeed
    })
  )
}

export const named = (settings: Settings, name: Job.SessionName): Option.Option<Session> =>
  Record.get(settings.sessions, name)

export const groupSessions = (settings: Settings): ReadonlyArray<Job.SessionName> =>
  settings.listeners.flatMap((listener) => (listener.groupSession === undefined ? [] : [listener.groupSession]))

export const mainSession = (settings: Settings): Session =>
  Record.get(settings.sessions, Job.main).pipe(Option.getOrElse(() => bare))

export const Resolved = Session.mapFields(Struct.assign({
  extensions: Schema.Array(Schema.String),
  skills: Schema.Array(Schema.String)
})).annotate({ identifier: "ResolvedSession" })

export type Resolved = typeof Resolved.Type

export const under = (session: Session, root: Directory): Resolved => ({
  ...session,
  extensions: session.extensions.map((each) => resolve(root, each)),
  skills: session.skills.map((each) => resolve(root, each))
})

export const paths = (settings: Settings, root: Directory): ReadonlyArray<string> => [
  ...Object.values(settings.sessions).flatMap((session) => {
    const resolved = under(session, root)

    return [...resolved.extensions, ...resolved.skills]
  }),
  ...settings.listeners.map((listener) => resolve(root, listener.module)),
  ...settings.sensors.map((sensor) => resolve(root, sensor.module))
]

export const modelParts = (name: ModelName) => {
  const slash = name.indexOf("/")

  return { provider: name.slice(0, slash), id: name.slice(slash + 1) }
}
