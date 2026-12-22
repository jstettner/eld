import { Effect, Schema } from "effect"
import { Time } from "eld"

const Remote = Schema.String.check(Schema.isPattern(/^(https:\/\/\S+|\/\S+)$/)).pipe(
  Schema.brand("BackupRemote")
)

const isWithinHome = (value: string): boolean => {
  if (
    value.length === 0 || value.startsWith("/") || value === "~" || value.startsWith("~/")
    || value.includes("\\") || value.includes("\0")
  ) {
    return false
  }

  return value.split("/").every((segment) => segment.length > 0 && segment !== "." && segment !== "..")
}

export const Within = Schema.NonEmptyString.check(
  Schema.makeFilter((value) => isWithinHome(value) || "a relative path within the account home")
).pipe(Schema.brand("BackupPath"))

export const Config = Schema.Struct({
  to: Remote,
  token: Schema.optional(Schema.RedactedFromValue(Schema.NonEmptyString)),
  every: Time.Minutes.pipe(Schema.withDecodingDefaultKey(Effect.succeed(Time.Minutes.make(240)))),
  include: Schema.optional(Schema.Array(Within))
}).annotate({ identifier: "BackupConfig" })

export type Config = typeof Config.Type
