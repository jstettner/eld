import { Effect, Option, Schema } from "effect"
import * as Client from "../Client.ts"
import * as Wire from "../Wire.ts"
import * as Calendar from "./Calendar.ts"
import * as Operations from "./Operations.ts"

const Free = Schema.Boolean.pipe(Schema.brand("EventFree"))

const ListCall = Schema.Struct({
  calendar: Schema.optionalKey(Wire.CalendarId),
  from: Schema.optionalKey(Calendar.Moment),
  to: Schema.optionalKey(Calendar.Moment)
}).annotate({ identifier: "CalendarListCall" })

const GetCall = Schema.Struct({
  id: Wire.EventId,
  calendar: Schema.optionalKey(Wire.CalendarId)
}).annotate({ identifier: "CalendarGetCall" })

const CreateCall = Schema.Struct({
  summary: Wire.Text,
  start: Calendar.Moment,
  end: Calendar.Moment,
  calendar: Schema.optionalKey(Wire.CalendarId),
  location: Schema.optionalKey(Wire.Text),
  description: Schema.optionalKey(Wire.Text),
  attendees: Schema.optionalKey(Schema.Array(Wire.Email)),
  free: Schema.optionalKey(Free),
  updates: Schema.optionalKey(Client.Updates)
}).annotate({ identifier: "CalendarCreateCall" })

const UpdateCall = Schema.Struct({
  id: Wire.EventId,
  calendar: Schema.optionalKey(Wire.CalendarId),
  summary: Schema.optionalKey(Wire.Text),
  start: Schema.optionalKey(Calendar.Moment),
  end: Schema.optionalKey(Calendar.Moment),
  location: Schema.optionalKey(Wire.Text),
  description: Schema.optionalKey(Wire.Text),
  attendees: Schema.optionalKey(Schema.Array(Wire.Email)),
  free: Schema.optionalKey(Free),
  updates: Schema.optionalKey(Client.Updates)
}).annotate({ identifier: "CalendarUpdateCall" })

const DeleteCall = Schema.Struct({
  id: Wire.EventId,
  calendar: Schema.optionalKey(Wire.CalendarId),
  updates: Schema.optionalKey(Client.Updates)
}).annotate({ identifier: "CalendarDeleteCall" })

const RsvpCall = Schema.Struct({
  id: Wire.EventId,
  answer: Calendar.Answer,
  calendar: Schema.optionalKey(Wire.CalendarId),
  updates: Schema.optionalKey(Client.Updates)
}).annotate({ identifier: "CalendarRsvpCall" })

const decodeList = Schema.decodeUnknownEffect(ListCall)

const decodeGet = Schema.decodeUnknownEffect(GetCall)

const decodeCreate = Schema.decodeUnknownEffect(CreateCall)

const decodeUpdate = Schema.decodeUnknownEffect(UpdateCall)

const decodeDelete = Schema.decodeUnknownEffect(DeleteCall)

const decodeRsvp = Schema.decodeUnknownEffect(RsvpCall)

const invalid = (error: Schema.SchemaError) => Operations.refuse(error.message)

const format = (
  value:
    | Calendar.Summary
    | ReadonlyArray<Calendar.Summary>
    | { readonly action: string; readonly id: Wire.EventId }
) => JSON.stringify(value, null, 2)

export const list = Effect.fn("CalendarTools.list")(function*(input: unknown) {
  const call = yield* decodeList(input).pipe(Effect.catch(invalid))

  return format(
    yield* Operations.list(
      Option.fromNullishOr(call.calendar),
      Option.fromNullishOr(call.from),
      Option.fromNullishOr(call.to)
    )
  )
})

export const get = Effect.fn("CalendarTools.get")(function*(input: unknown) {
  const call = yield* decodeGet(input).pipe(Effect.catch(invalid))

  return format(yield* Operations.get(call.id, call.calendar ?? Calendar.PRIMARY))
})

export const create = Effect.fn("CalendarTools.create")(function*(input: unknown) {
  const call = yield* decodeCreate(input).pipe(Effect.catch(invalid))

  const changes: Calendar.Changes = {
    summary: call.summary,
    start: call.start,
    end: call.end,
    location: call.location,
    description: call.description,
    attendees: call.attendees,
    busy: call.free === undefined ? undefined : Calendar.busy(!call.free)
  }

  return format(yield* Operations.create(call.calendar ?? Calendar.PRIMARY, changes, call.updates ?? "all"))
})

export const update = Effect.fn("CalendarTools.update")(function*(input: unknown) {
  const call = yield* decodeUpdate(input).pipe(Effect.catch(invalid))

  const changes: Calendar.Changes = {
    summary: call.summary,
    start: call.start,
    end: call.end,
    location: call.location,
    description: call.description,
    attendees: call.attendees,
    busy: call.free === undefined ? undefined : Calendar.busy(!call.free)
  }

  return format(yield* Operations.update(call.calendar ?? Calendar.PRIMARY, call.id, changes, call.updates ?? "all"))
})

export const remove = Effect.fn("CalendarTools.remove")(function*(input: unknown) {
  const call = yield* decodeDelete(input).pipe(Effect.catch(invalid))

  return format(yield* Operations.remove(call.calendar ?? Calendar.PRIMARY, call.id, call.updates ?? "all"))
})

export const rsvp = Effect.fn("CalendarTools.rsvp")(function*(input: unknown) {
  const call = yield* decodeRsvp(input).pipe(Effect.catch(invalid))

  return format(yield* Operations.rsvp(call.calendar ?? Calendar.PRIMARY, call.id, call.answer, call.updates ?? "all"))
})
