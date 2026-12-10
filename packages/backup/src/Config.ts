import { Effect, Schema } from "effect"
import { Time } from "eld"

const Remote = Schema.String.check(Schema.isPattern(/^(https:\/\/\S+|\/\S+)$/)).pipe(
  Schema.brand("BackupRemote")
)

export const Config = Schema.Struct({
  to: Remote,
  token: Schema.optional(Schema.RedactedFromValue(Schema.NonEmptyString)),
  every: Time.Minutes.pipe(Schema.withDecodingDefaultKey(Effect.succeed(Time.Minutes.make(240))))
}).annotate({ identifier: "BackupConfig" })

export type Config = typeof Config.Type
