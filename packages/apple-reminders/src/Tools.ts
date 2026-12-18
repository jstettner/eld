import { Effect, Option, Schema } from "effect"
import * as Errors from "./Errors.ts"
import * as Operations from "./Operations.ts"
import * as Wire from "./Wire.ts"

const ListCall = Schema.Struct({
  list: Schema.optionalKey(Wire.ListName),
  includeCompleted: Schema.optionalKey(Wire.IncludeCompleted)
}).annotate({ identifier: "AppleRemindersListCall" })

const AddCall = Schema.Struct({
  title: Wire.Title,
  list: Schema.optionalKey(Wire.ListName),
  notes: Schema.optionalKey(Wire.Notes),
  url: Schema.optionalKey(Wire.Url),
  due: Schema.optionalKey(Wire.Due),
  priority: Schema.optionalKey(Wire.Priority)
}).annotate({ identifier: "AppleRemindersAddCall" })

const UpdateCall = Schema.Struct({
  id: Wire.ReminderId,
  list: Schema.optionalKey(Wire.ListName),
  title: Schema.optionalKey(Wire.Title),
  notes: Schema.optionalKey(Schema.NullOr(Wire.Notes)),
  url: Schema.optionalKey(Schema.NullOr(Wire.Url)),
  due: Schema.optionalKey(Schema.NullOr(Wire.Due)),
  priority: Schema.optionalKey(Wire.Priority)
}).annotate({ identifier: "AppleRemindersUpdateCall" })

const CompleteCall = Schema.Struct({
  id: Wire.ReminderId,
  list: Schema.optionalKey(Wire.ListName),
  completed: Schema.optionalKey(Wire.Completed)
}).annotate({ identifier: "AppleRemindersCompleteCall" })

const RemoveCall = Schema.Struct({
  id: Wire.ReminderId,
  list: Schema.optionalKey(Wire.ListName)
}).annotate({ identifier: "AppleRemindersRemoveCall" })

const decodeList = Schema.decodeUnknownEffect(ListCall)

const decodeAdd = Schema.decodeUnknownEffect(AddCall)

const decodeUpdate = Schema.decodeUnknownEffect(UpdateCall)

const decodeComplete = Schema.decodeUnknownEffect(CompleteCall)

const decodeRemove = Schema.decodeUnknownEffect(RemoveCall)

const invalid = (error: Schema.SchemaError) =>
  Errors.fail(new Errors.InvalidInput({ detail: Errors.Detail.make(error.message) }))

const format = (
  value:
    | Wire.Reminder
    | Wire.Removed
    | { readonly lists: ReadonlyArray<Wire.ListName>; readonly reminders: ReadonlyArray<Wire.Reminder> }
) => JSON.stringify(value, null, 2)

export const list = Effect.fn("AppleRemindersTools.list")(function*(input: unknown) {
  const call = yield* decodeList(input).pipe(Effect.mapError(invalid))

  return format(
    yield* Operations.list(
      Option.fromNullishOr(call.list),
      call.includeCompleted ?? Wire.IncludeCompleted.make(false)
    )
  )
})

export const add = Effect.fn("AppleRemindersTools.add")(function*(input: unknown) {
  const call = yield* decodeAdd(input).pipe(Effect.mapError(invalid))
  const { list: target, ...fields } = call

  return format(yield* Operations.add(Option.fromNullishOr(target), fields))
})

export const update = Effect.fn("AppleRemindersTools.update")(function*(input: unknown) {
  const call = yield* decodeUpdate(input).pipe(Effect.mapError(invalid))
  const { id, list: target, ...fields } = call

  return format(yield* Operations.update(Option.fromNullishOr(target), id, fields))
})

export const complete = Effect.fn("AppleRemindersTools.complete")(function*(input: unknown) {
  const call = yield* decodeComplete(input).pipe(Effect.mapError(invalid))

  return format(
    yield* Operations.complete(
      Option.fromNullishOr(call.list),
      call.id,
      call.completed ?? Wire.Completed.make(true)
    )
  )
})

export const remove = Effect.fn("AppleRemindersTools.remove")(function*(input: unknown) {
  const call = yield* decodeRemove(input).pipe(Effect.mapError(invalid))

  return format(yield* Operations.remove(Option.fromNullishOr(call.list), call.id))
})
