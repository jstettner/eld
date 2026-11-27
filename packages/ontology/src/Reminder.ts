import { Option, Record, Schema } from "effect"
import { Time } from "eld"
import * as Overview from "./Overview.ts"

export const Reminder = Schema.Struct({ path: Overview.NotePath, at: Time.EpochMillis }).annotate({
  identifier: "Reminder"
})

export type Reminder = typeof Reminder.Type

export const Emitted = Schema.Record(Overview.NotePath, Time.EpochMillis).annotate({ identifier: "RemindersEmitted" })

export type Emitted = typeof Emitted.Type

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/

export const isTimestamp = (value: string): boolean => TIMESTAMP.test(value) && !Number.isNaN(Date.parse(value))

export const parse = (note: Overview.Note): Option.Option<Reminder> =>
  Option.fromNullishOr(/^Remind:[ \t]*(\S+)[ \t]*$/m.exec(note.text)?.[1]).pipe(
    Option.filter(isTimestamp),
    Option.map((value) => Date.parse(value)),
    Option.filter((at) => !Number.isNaN(at)),
    Option.map((at) => ({ path: note.path, at: Time.EpochMillis.make(at) }))
  )

export interface Sync {
  readonly emit: ReadonlyArray<Reminder>
  readonly cancel: ReadonlyArray<Overview.NotePath>
  readonly emitted: Emitted
}

export const sync = (
  previous: Option.Option<Emitted>,
  reminders: ReadonlyArray<Reminder>,
  now: Time.EpochMillis
): Sync => {
  const current: Emitted = Record.fromIterableWith(reminders, (each) => [each.path, each.at])

  const known = Option.getOrElse(
    previous,
    (): Emitted => Record.filter(current, (at) => at <= now)
  )

  return {
    emit: reminders.filter((each) => !Option.contains(Record.get(known, each.path), each.at)),
    cancel: Record.keys(known).filter((path) => !Record.has(current, path)),
    emitted: current
  }
}
