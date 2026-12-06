import { DateTime, Effect, Option, Schema } from "effect"
import * as Client from "../Client.ts"
import * as Wire from "../Wire.ts"
import * as Calendar from "./Calendar.ts"

const Issue = Schema.String.pipe(Schema.brand("CalendarIssue"))

class Refused extends Schema.TaggedError<Refused>()("CalendarRefused", { issue: Issue }) {
  override get message(): string {
    return this.issue
  }
}

class EventNotFound extends Schema.TaggedError<EventNotFound>()("EventNotFound", {
  calendar: Wire.CalendarId,
  event: Wire.EventId,
  cause: Schema.Defect()
}) {
  override get message(): string {
    return `event ${this.event} wasn't found on the ${this.calendar} calendar (HTTP 404); if it's on a shared calendar, pass --calendar <address>`
  }
}

export const refuse = (issue: string) => Effect.fail(new Refused({ issue: Issue.make(issue) }))

const validMoment = (value: Calendar.Moment) =>
  Calendar.isMoment(value)
    ? Effect.succeed(value)
    : refuse(`${value} needs a time zone offset (2026-11-27T09:00:00-05:00), or is a date (2026-11-27)`)

const optionalMoment = (value: Option.Option<Calendar.Moment>) =>
  Option.match(value, { onNone: () => Effect.succeedNone, onSome: (each) => Effect.asSome(validMoment(each)) })

export const list = Effect.fn("CalendarOperations.list")(function*(
  calendar: Option.Option<Wire.CalendarId>,
  from: Option.Option<Calendar.Moment>,
  to: Option.Option<Calendar.Moment>
) {
  const client = yield* Client.make
  const zone = yield* DateTime.CurrentTimeZone
  const now = yield* DateTime.now

  const { start, end } = yield* Option.match(
    Calendar.range(yield* optionalMoment(from), yield* optionalMoment(to), now, zone),
    { onNone: () => refuse("from or to isn't a valid date"), onSome: Effect.succeed }
  )

  const ids = yield* Option.match(calendar, {
    onNone: () => Effect.map(client.calendars(), Calendar.readable),
    onSome: (id) => Effect.succeed([id])
  })

  const lists = yield* Effect.forEach(
    ids,
    (id) => Effect.map(client.events(id, start, end), (found) => ({ calendar: id, events: found }))
  )

  return Calendar.merged(lists, zone)
})

export const get = Effect.fn("CalendarOperations.get")(function*(
  id: Wire.EventId,
  calendar: Wire.CalendarId
) {
  const client = yield* Client.make
  const zone = yield* DateTime.CurrentTimeZone

  const found = yield* client.event(calendar, id).pipe(
    Effect.mapError((error) =>
      error.status === 404 && calendar === Calendar.PRIMARY
        ? new EventNotFound({ calendar, event: id, cause: error })
        : error
    )
  )

  return Calendar.summary(found, calendar, zone)
})

export const create = Effect.fn("CalendarOperations.create")(function*(
  calendar: Wire.CalendarId,
  changes: Calendar.Changes,
  updates: Client.Updates
) {
  if (
    changes.summary === undefined || changes.summary.trim() === "" || changes.start === undefined
    || changes.end === undefined
  ) {
    return yield* refuse("give summary, start and end")
  }

  const start = yield* validMoment(changes.start)
  const end = yield* validMoment(changes.end)
  const client = yield* Client.make
  const zone = yield* DateTime.CurrentTimeZone
  const created = yield* client.create(calendar, { ...changes, start, end }, updates)

  return { action: "created", ...Calendar.summary(created, calendar, zone) }
})

export const update = Effect.fn("CalendarOperations.update")(function*(
  calendar: Wire.CalendarId,
  id: Wire.EventId,
  changes: Calendar.Changes,
  updates: Client.Updates
) {
  const start = Option.getOrUndefined(yield* optionalMoment(Option.fromNullishOr(changes.start)))
  const end = Option.getOrUndefined(yield* optionalMoment(Option.fromNullishOr(changes.end)))
  const client = yield* Client.make
  const zone = yield* DateTime.CurrentTimeZone
  const changed = yield* client.update(calendar, id, Calendar.body({ ...changes, start, end }), updates)

  return { action: "updated", ...Calendar.summary(changed, calendar, zone) }
})

export const remove = Effect.fn("CalendarOperations.remove")(function*(
  calendar: Wire.CalendarId,
  id: Wire.EventId,
  updates: Client.Updates
) {
  const client = yield* Client.make

  yield* client.remove(calendar, id, updates)

  return { action: "deleted", id }
})

export const rsvp = Effect.fn("CalendarOperations.rsvp")(function*(
  calendar: Wire.CalendarId,
  id: Wire.EventId,
  answer: Calendar.Answer,
  updates: Client.Updates
) {
  const client = yield* Client.make
  const current = yield* client.event(calendar, id)

  const attendees = yield* Option.match(Calendar.answered(current, answer), {
    onNone: () => refuse("that calendar isn't an attendee of this event"),
    onSome: Effect.succeed
  })

  const zone = yield* DateTime.CurrentTimeZone
  const changed = yield* client.update(calendar, id, { attendees }, updates)

  return { action: answer, ...Calendar.summary(changed, calendar, zone) }
})
