import { ExtensionConfig, Name as ExtensionName, ResourcePath } from "@eld/sdk/Extension"
import { Array, Effect, Option, Record, Result, Schema, Struct } from "effect"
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

export const Mcp = Schema.Boolean.pipe(Schema.brand("SessionMcp"))

export type Mcp = typeof Mcp.Type

const Isolated = Schema.Boolean.pipe(Schema.brand("SessionIsolated"))

export const Session = Schema.Struct({
  extends: Schema.optional(Job.SessionName),
  extensions: Schema.Array(Source).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  skills: Schema.Array(Source).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  mcp: Schema.optional(Mcp),
  isolated: Schema.optional(Isolated),
  model: Schema.optional(ModelName),
  thinking: Schema.optional(Thinking),
  tools: Schema.optional(Schema.Array(ToolName)),
  compactAfterIdle: Schema.optional(Time.Minutes)
}).annotate({ identifier: "Session" })

export type Session = typeof Session.Type

export const Package = Schema.Struct({
  module: Schema.optional(Source),
  config: ExtensionConfig.pipe(Schema.withDecodingDefaultKey(Effect.succeed(ExtensionConfig.make({}))))
}).annotate({ identifier: "Package" })

export type Package = typeof Package.Type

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

export const Settings = Schema.Struct({
  sessions: Schema.Record(Job.SessionName, Session).pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
  packages: Schema.Record(ExtensionName, Package).pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
  person: Schema.optional(Person),
  backup: Schema.optional(Backup)
}).annotate({ identifier: "Settings" })

export type Settings = typeof Settings.Type

export const empty: Settings = { sessions: {}, packages: {} }

export const zoneOf = (settings: Settings): Option.Option<Trigger.Zone> => Option.fromNullishOr(settings.person?.zone)

export const personOf = (settings: Settings): Person => settings.person ?? {}

const bare: Session = { extensions: [], skills: [] }

const mergeSessions = (parent: Session, child: Session): Session => ({
  extends: child.extends,
  extensions: Array.dedupe([...parent.extensions, ...child.extensions]),
  skills: Array.dedupe([...parent.skills, ...child.skills]),
  mcp: child.mcp ?? parent.mcp,
  isolated: child.isolated ?? parent.isolated,
  model: child.model ?? parent.model,
  thinking: child.thinking ?? parent.thinking,
  tools: child.tools ?? parent.tools,
  compactAfterIdle: child.compactAfterIdle ?? parent.compactAfterIdle
})

const resolveChain = (
  settings: Settings,
  name: Job.SessionName,
  seen: ReadonlyArray<Job.SessionName>
): Result.Result<Session, string> => {
  const found = Record.get(settings.sessions, name)

  if (Option.isNone(found)) {
    return Result.fail(
      seen.length === 0
        ? `eld.json has no session named ${name}`
        : `session ${seen[seen.length - 1]} extends ${name}, which eld.json doesn't define`
    )
  }

  const current = found.value

  if (current.extends === undefined) return Result.succeed(current)

  const parentName = current.extends
  const nextSeen = [...seen, name]

  if (nextSeen.includes(parentName)) {
    return Result.fail(`session ${name} has an extends cycle through ${parentName}`)
  }

  return Result.map(resolveChain(settings, parentName, nextSeen), (base) => mergeSessions(base, current))
}

export const resolveSession = (settings: Settings, name: Job.SessionName): Result.Result<Session, string> =>
  resolveChain(settings, name, [])

export const sessionFor = (settings: Settings, job: Job.Job): Result.Result<Session, string> =>
  job.session === undefined ? Result.succeed(bare) : resolveSession(settings, job.session)

export const named = (settings: Settings, name: Job.SessionName): Option.Option<Session> =>
  Record.get(settings.sessions, name)

export const mainSession = (settings: Settings): Result.Result<Session, string> =>
  Record.has(settings.sessions, Job.main) ? resolveSession(settings, Job.main) : Result.succeed(bare)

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
  ...Object.values(settings.packages).flatMap((pkg) => pkg.module === undefined ? [] : [resolve(root, pkg.module)])
]

export const modelParts = (name: ModelName) => {
  const slash = name.indexOf("/")

  return { provider: name.slice(0, slash), id: name.slice(slash + 1) }
}
