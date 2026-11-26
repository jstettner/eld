import { Option, Schema } from "effect"
import * as Wire from "./Wire.ts"

const Text = Schema.String.pipe(Schema.brand("EventText"))

const Moment = Schema.String.pipe(Schema.brand("EventMoment"))

export type Moment = typeof Moment.Type

const Email = Schema.String.pipe(Schema.brand("AttendeeEmail"))

const Response = Schema.String.pipe(Schema.brand("AttendeeResponse"))

export const Summary = Schema.Struct({
  id: Wire.EventId,
  status: Text,
  summary: Text,
  start: Moment,
  end: Moment,
  location: Text,
  description: Text,
  organizer: Email,
  attendees: Schema.Array(Schema.Struct({ email: Email, response: Response })),
  busy: Schema.Boolean.pipe(Schema.brand("EventBusy")),
  link: Text
}).annotate({ identifier: "EventSummary" })

export type Summary = typeof Summary.Type

const moment = (when: Option.Option<Wire.When>): Moment =>
  Moment.make(
    Option.getOrElse(Option.flatMap(when, (each) => Option.fromNullishOr(each.dateTime ?? each.date)), () => "")
  )

export const summary = (event: Wire.Event): Summary => ({
  id: event.id,
  status: Text.make(event.status ?? ""),
  summary: Text.make(event.summary ?? ""),
  start: moment(Option.fromNullishOr(event.start)),
  end: moment(Option.fromNullishOr(event.end)),
  location: Text.make(event.location ?? ""),
  description: Text.make(event.description ?? ""),
  organizer: Email.make(event.organizer?.email ?? ""),
  attendees: (event.attendees ?? []).map((attendee) => ({
    email: Email.make(attendee.email ?? ""),
    response: Response.make(attendee.responseStatus ?? "")
  })),
  busy: Summary.fields.busy.make(event.transparency !== "transparent"),
  link: Text.make(event.htmlLink ?? "")
})

export const Changes = Schema.Struct({
  summary: Schema.optional(Text),
  description: Schema.optional(Text),
  location: Schema.optional(Text),
  start: Schema.optional(Moment),
  end: Schema.optional(Moment),
  attendees: Schema.optional(Schema.Array(Email)),
  busy: Schema.optional(Summary.fields.busy)
}).annotate({ identifier: "EventChanges" })

export type Changes = typeof Changes.Type

export const text = (value: string) => Text.make(value)

export const at = (value: string) => Moment.make(value)

export const email = (value: string) => Email.make(value)

export const busy = (value: boolean) => Summary.fields.busy.make(value)

const DAY = /^\d{4}-\d{2}-\d{2}$/

const when = (value: Moment): Wire.When =>
  DAY.test(value) ? { date: Wire.Day.make(value) } : { dateTime: Wire.Instant.make(value) }

export const body = (changes: Changes): Wire.EventPatch => ({
  summary: changes.summary === undefined ? undefined : Wire.Text.make(changes.summary),
  description: changes.description === undefined ? undefined : Wire.Text.make(changes.description),
  location: changes.location === undefined ? undefined : Wire.Text.make(changes.location),
  start: changes.start === undefined ? undefined : when(changes.start),
  end: changes.end === undefined ? undefined : when(changes.end),
  attendees: changes.attendees?.map((each) => ({ email: Wire.Email.make(each) })),
  transparency: changes.busy === undefined ? undefined : Wire.Transparency.make(changes.busy ? "opaque" : "transparent")
})

export const timed = (value: Moment): boolean => !DAY.test(value) && /(?:Z|[+-]\d{2}:\d{2})$/.test(value)

export const answered = (
  event: Wire.Event,
  response: "accepted" | "declined" | "tentative"
): Option.Option<ReadonlyArray<Wire.Attendee>> =>
  Option.map(
    Option.filter(Option.fromNullishOr(event.attendees), (all) => all.some((each) => each.self === true)),
    (all) => all.map((each) => each.self === true ? { ...each, responseStatus: Wire.Response.make(response) } : each)
  )
