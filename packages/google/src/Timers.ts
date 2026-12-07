import { Array, Option, Record, Schema } from "effect"
import { Time } from "eld"
import * as Kind from "eld/Signal/Kind"
import * as Signal from "eld/Signal/Signal"
import * as Subjects from "./Subjects.ts"
import * as Wire from "./Wire.ts"

const upcoming = Kind.Kind.make("google/upcoming")

const ended = Kind.Kind.make("google/ended")

const LEAD = 4 * 60 * 60_000

export const Emitted = Schema.Record(Signal.Key, Schema.Struct({ kind: Kind.Kind, at: Time.EpochMillis })).annotate({
  identifier: "GoogleTimersEmitted"
})

export type Emitted = typeof Emitted.Type

export const Timer = Schema.Struct({
  kind: Kind.Kind,
  key: Signal.Key,
  subject: Signal.Subject,
  at: Time.EpochMillis,
  data: Schema.Struct({ calendar: Wire.CalendarId, id: Wire.EventId, start: Wire.Instant, end: Wire.Instant })
}).annotate({ identifier: "GoogleTimer" })

export type Timer = typeof Timer.Type

const SKIPPED: ReadonlyArray<string> = ["workingLocation", "outOfOffice"]

const attended = (event: Wire.Event): boolean =>
  event.status !== "cancelled"
  && !SKIPPED.includes(event.eventType ?? "default")
  && !(event.attendees ?? []).some((each) => each.self === true && each.responseStatus === "declined")

export const timers = (
  events: ReadonlyArray<{ readonly calendar: Wire.CalendarId; readonly event: Wire.Event }>,
  now: Time.EpochMillis
): ReadonlyArray<Timer> =>
  Array.dedupeWith(events, (a, b) => a.event.id === b.event.id).flatMap(({ calendar, event }) => {
    if (!attended(event)) return []

    return Option.match(
      Option.all([Option.fromNullishOr(event.start?.dateTime), Option.fromNullishOr(event.end?.dateTime)]),
      {
        onNone: () => [],
        onSome: ([start, end]) => {
          const starts = Date.parse(start)
          const ends = Date.parse(end)
          const data = { calendar, id: event.id, start, end }

          return [
            ...(starts > now
              ? [{
                kind: upcoming,
                key: Signal.Key.make(`${event.id} upcoming`),
                subject: Subjects.event(event.id),
                at: Time.EpochMillis.make(starts - LEAD),
                data
              }]
              : []),
            ...(ends > now
              ? [{
                kind: ended,
                key: Signal.Key.make(`${event.id} ended`),
                subject: Subjects.event(event.id),
                at: Time.EpochMillis.make(ends),
                data
              }]
              : [])
          ]
        }
      }
    )
  })

export const Plan = Schema.Struct({
  emit: Schema.Array(Timer),
  cancel: Schema.Array(Schema.Struct({ kind: Kind.Kind, key: Signal.Key })),
  emitted: Emitted
}).annotate({ identifier: "GoogleTimersPlan" })

export type Plan = typeof Plan.Type

export const plan = (previous: Option.Option<Emitted>, wanted: ReadonlyArray<Timer>, now: Time.EpochMillis): Plan => {
  const current: Emitted = Record.fromIterableWith(wanted, (each) => [each.key, { kind: each.kind, at: each.at }])

  const known = Option.getOrElse(previous, () => Record.filter(current, ({ at }) => at <= now))

  return {
    emit: wanted.filter((each) => !Option.exists(Record.get(known, each.key), ({ at }) => at === each.at)),
    cancel: Record.toEntries(known).flatMap(([key, { kind }]) => (Record.has(current, key) ? [] : [{ kind, key }])),
    emitted: current
  }
}
