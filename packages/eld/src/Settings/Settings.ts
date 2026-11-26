import { Effect, Option, Record, Result, Schema } from "effect"
import * as Job from "../Job/Job.ts"

const Source = Schema.NonEmptyString.pipe(Schema.brand("ResourcePath"))

export const Resources = Schema.Struct({
  extensions: Schema.Array(Source).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  skills: Schema.Array(Source).pipe(Schema.withDecodingDefaultKey(Effect.succeed([])))
}).annotate({ identifier: "Resources" })

export type Resources = typeof Resources.Type

export const Settings = Schema.Struct({
  sessions: Schema.Record(Job.SessionName, Resources).pipe(Schema.withDecodingDefaultKey(Effect.succeed({})))
}).annotate({ identifier: "Settings" })

export type Settings = typeof Settings.Type

export const empty: Settings = { sessions: {} }

const bare: Resources = { extensions: [], skills: [] }

export const resourcesFor = (settings: Settings, job: Job.Job): Result.Result<Resources, string> => {
  if (job.session === undefined) return Result.succeed(bare)

  const name = job.session

  return Record.get(settings.sessions, name).pipe(
    Option.match({
      onNone: () => Result.fail(`eld.json has no session named ${name}`),
      onSome: Result.succeed
    })
  )
}
