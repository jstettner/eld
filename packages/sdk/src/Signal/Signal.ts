import { Schema, Struct } from "effect"
import * as Time from "../Time.ts"
import * as Kind from "./Kind.ts"

export const Id = Schema.String.check(Schema.isPattern(/^\d+-[0-9a-f-]+$/)).pipe(Schema.brand("SignalId"))

export type Id = typeof Id.Type

export const Key = Schema.NonEmptyString.pipe(Schema.brand("SignalKey"))

export type Key = typeof Key.Type

export const Subject = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]*:.+$/)).pipe(
  Schema.brand("SignalSubject")
)

export type Subject = typeof Subject.Type

export const Signal = Schema.Struct({
  id: Id,
  kind: Kind.Kind,
  key: Schema.optional(Key),
  subject: Schema.optional(Subject),
  at: Time.EpochMillis,
  data: Schema.optional(Schema.Json)
}).annotate({ identifier: "Signal" })

export type Signal = typeof Signal.Type

export const Draft = Signal.mapFields(Struct.omit(["id"])).annotate({ identifier: "SignalDraft" })

export type Draft = typeof Draft.Type

export const isDue = (signal: Signal, now: Time.EpochMillis): boolean => signal.at <= now
