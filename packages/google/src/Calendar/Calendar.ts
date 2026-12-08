import { DateTime, Option, Schema } from "effect"
import * as Wire from "../Wire.ts"

export const PRIMARY = Wire.CalendarId.make("primary")

export const Moment = Schema.String.pipe(Schema.brand("EventMoment"))

export type Moment = typeof Moment.Type

export const Answer = Schema.Literals(["accepted", "declined", "tentative"])

export type Answer = typeof Answer.Type

const Label = Schema.String.pipe(Schema.brand("EventLabel"))

export const Summary = Schema.Struct({
  id: Wire.EventId,
  calendar: Wire.CalendarId,
  status: Schema.optional(Wire.EventStatus),
  summary: Schema.optional(Wire.Text),
  when: Schema.optional(Label),
  start: Schema.optional(Moment),
  end: Schema.optional(Moment),
  created: Schema.optional(Moment),
  updated: Schema.optional(Moment),
  location: Schema.optional(Wire.Text),
  description: Schema.optional(Wire.Text),
  organizer: Schema.optional(Wire.Email),
  attendees: Schema.Array(Schema.Struct({
    email: Schema.optional(Wire.Email),
    response: Schema.optional(Wire.Response)
  })),
  busy: Schema.Boolean.pipe(Schema.brand("EventBusy")),
  link: Schema.optional(Wire.Link)
}).annotate({ identifier: "EventSummary" })

export type Summary = typeof Summary.Type

const moment = (when: Option.Option<Wire.When>): Option.Option<Moment> =>
  Option.flatMap(when, (each) => Option.map(Option.fromNullishOr(each.dateTime ?? each.date), Moment.make))

const DAY = /^\d{4}-\d{2}-\d{2}$/

const utc = DateTime.zoneMakeOffset(0)

const wall = (value: string, zone: DateTime.TimeZone) =>
  DateTime.makeZoned(value, { timeZone: zone, adjustForTimeZone: true })

const instant = (value: Moment, zone: DateTime.TimeZone) =>
  DAY.test(value) ? wall(`${value}T00:00:00`, utc) : DateTime.makeZoned(value, { timeZone: zone })

const dayOf = (value: DateTime.Zoned) =>
  DateTime.format(value, { weekday: "short", month: "short", day: "numeric", locale: "en-US" })

const timeOf = (value: DateTime.Zoned) =>
  DateTime.format(value, { hour: "numeric", minute: "2-digit", locale: "en-US" })

const spoken = (start: DateTime.Zoned, end: DateTime.Zoned, allDay: boolean): string => {
  if (allDay) {
    const last = DateTime.subtract(end, { days: 1 })

    return dayOf(last) === dayOf(start) ? `${dayOf(start)}, all day` : `${dayOf(start)} to ${dayOf(last)}, all day`
  }

  return dayOf(end) === dayOf(start)
    ? `${dayOf(start)}, ${timeOf(start)} to ${timeOf(end)}`
    : `${dayOf(start)}, ${timeOf(start)} to ${dayOf(end)}, ${timeOf(end)}`
}

const label = (start: Moment, end: Moment, zone: DateTime.TimeZone): Option.Option<typeof Label.Type> =>
  Option.zipWith(instant(start, zone), instant(end, zone), (from, to) => Label.make(spoken(from, to, DAY.test(start))))

const bound = (value: Moment, zone: DateTime.TimeZone): Option.Option<Moment> =>
  DAY.test(value)
    ? Option.map(wall(`${value}T00:00:00`, zone), (midnight) => Moment.make(DateTime.formatIsoOffset(midnight)))
    : Option.some(value)

const Range = Schema.Struct({ start: Moment, end: Moment }).annotate({ identifier: "EventRange" })

type Range = typeof Range.Type

const nextDay = (value: Moment) =>
  Option.map(
    wall(`${value}T00:00:00`, utc),
    (midnight) => Moment.make(DateTime.formatIsoDateUtc(DateTime.add(midnight, { days: 1 })))
  )

const through = (value: Moment, zone: DateTime.TimeZone): Option.Option<Moment> =>
  DAY.test(value) ? Option.flatMap(nextDay(value), (after) => bound(after, zone)) : Option.some(value)

const later = (start: Moment) =>
  Option.map(DateTime.make(start), (from) => Moment.make(DateTime.formatIso(DateTime.add(from, { days: 7 }))))

export const range = (
  from: Option.Option<Moment>,
  to: Option.Option<Moment>,
  now: DateTime.Utc,
  zone: DateTime.TimeZone
): Option.Option<Range> =>
  Option.flatMap(
    Option.match(from, {
      onNone: () => Option.some(Moment.make(DateTime.formatIso(now))),
      onSome: (each) => bound(each, zone)
    }),
    (start) =>
      Option.map(
        Option.match(to, { onNone: () => later(start), onSome: (each) => through(each, zone) }),
        (end) => Range.make({ start, end })
      )
  )

const localized = (value: Option.Option<typeof Wire.Instant.Type>, zone: DateTime.TimeZone): Option.Option<Moment> =>
  Option.map(
    value,
    (raw) =>
      Option.match(DateTime.make(raw), {
        onNone: () => Moment.make(raw),
        onSome: (parsed) => Moment.make(DateTime.formatIsoOffset(DateTime.setZone(parsed, zone)))
      })
  )

export const summary = (event: Wire.Event, calendar: Wire.CalendarId, zone: DateTime.TimeZone): Summary => {
  const start = moment(Option.fromNullishOr(event.start))
  const end = moment(Option.fromNullishOr(event.end))

  return {
    id: event.id,
    calendar,
    status: event.status,
    summary: event.summary,
    when: Option.getOrUndefined(Option.flatMap(Option.all([start, end]), ([from, to]) => label(from, to, zone))),
    start: Option.getOrUndefined(start),
    end: Option.getOrUndefined(end),
    created: Option.getOrUndefined(localized(Option.fromNullishOr(event.created), zone)),
    updated: Option.getOrUndefined(localized(Option.fromNullishOr(event.updated), zone)),
    location: event.location,
    description: event.description,
    organizer: event.organizer?.email,
    attendees: (event.attendees ?? []).map((attendee) => ({
      email: attendee.email,
      response: attendee.responseStatus
    })),
    busy: Summary.fields.busy.make(event.transparency !== "transparent"),
    link: event.htmlLink
  }
}

export const Changes = Schema.Struct({
  summary: Schema.optional(Wire.Text),
  description: Schema.optional(Wire.Text),
  location: Schema.optional(Wire.Text),
  start: Schema.optional(Moment),
  end: Schema.optional(Moment),
  attendees: Schema.optional(Schema.Array(Wire.Email)),
  busy: Schema.optional(Summary.fields.busy)
}).annotate({ identifier: "EventChanges" })

export type Changes = typeof Changes.Type

export const text = (value: string) => Wire.Text.make(value)

export const at = (value: string) => Moment.make(value)

export const email = (value: string) => Wire.Email.make(value)

export const busy = (value: boolean) => Summary.fields.busy.make(value)

const when = (value: Moment): Wire.When =>
  DAY.test(value)
    ? { date: Wire.Day.make(value), dateTime: null }
    : { dateTime: Wire.Instant.make(value), date: null }

export const body = (changes: Changes): Wire.EventPatch => ({
  summary: changes.summary,
  description: changes.description,
  location: changes.location,
  start: changes.start === undefined ? undefined : when(changes.start),
  end: changes.end === undefined ? undefined : when(changes.end),
  attendees: changes.attendees?.map((each) => ({ email: each })),
  transparency: changes.busy === undefined ? undefined : Wire.Transparency.make(changes.busy ? "opaque" : "transparent")
})

const validDay = (value: Moment): boolean =>
  DAY.test(value)
  && Option.exists(wall(`${value}T00:00:00`, utc), (midnight) => DateTime.formatIsoDateUtc(midnight) === value)

const timed = (value: Moment): boolean =>
  !DAY.test(value) && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Option.isSome(DateTime.make(value))

export const isMoment = (value: Moment): boolean => validDay(value) || timed(value)

export const answered = (
  event: Wire.Event,
  response: Answer
): Option.Option<ReadonlyArray<Wire.Attendee>> =>
  Option.map(
    Option.filter(Option.fromNullishOr(event.attendees), (all) => all.some((each) => each.self === true)),
    (all) => all.map((each) => each.self === true ? { ...each, responseStatus: Wire.Response.make(response) } : each)
  )

const READABLE = new Set(["reader", "writer", "owner"])

export const readable = (entries: ReadonlyArray<Wire.CalendarEntry>): ReadonlyArray<Wire.CalendarId> =>
  entries.flatMap((entry) => READABLE.has(entry.accessRole ?? "") ? [entry.id] : [])

const startOf = (each: Summary) =>
  Option.getOrElse(
    Option.flatMap(
      Option.fromNullishOr(each.start),
      (start) => Option.map(instant(start, utc), DateTime.toEpochMillis)
    ),
    () => Number.POSITIVE_INFINITY
  )

export const merged = (
  calendars: ReadonlyArray<{ readonly calendar: Wire.CalendarId; readonly events: ReadonlyArray<Wire.Event> }>,
  zone: DateTime.TimeZone
): ReadonlyArray<Summary> =>
  calendars
    .flatMap(({ calendar, events }) => events.map((event) => summary(event, calendar, zone)))
    .toSorted((a, b) => startOf(a) - startOf(b))
