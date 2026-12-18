import { Effect, Schema } from "effect"
import * as Errors from "./Errors.ts"
import * as Protocol from "./Protocol.ts"
import type * as Wire from "./Wire.ts"

const decodeList = Schema.decodeUnknownEffect(Protocol.ListCall)

const decodeAdd = Schema.decodeUnknownEffect(Protocol.AddCall)

const decodeUpdate = Schema.decodeUnknownEffect(Protocol.UpdateCall)

const decodeComplete = Schema.decodeUnknownEffect(Protocol.CompleteCall)

const decodeRemove = Schema.decodeUnknownEffect(Protocol.RemoveCall)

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
  const reminders = yield* Protocol.Reminders

  return format(yield* reminders["apple-reminders/list"](call))
})

export const add = Effect.fn("AppleRemindersTools.add")(function*(input: unknown) {
  const call = yield* decodeAdd(input).pipe(Effect.mapError(invalid))
  const reminders = yield* Protocol.Reminders

  return format(yield* reminders["apple-reminders/add"](call))
})

export const update = Effect.fn("AppleRemindersTools.update")(function*(input: unknown) {
  const call = yield* decodeUpdate(input).pipe(Effect.mapError(invalid))
  const reminders = yield* Protocol.Reminders

  return format(yield* reminders["apple-reminders/update"](call))
})

export const complete = Effect.fn("AppleRemindersTools.complete")(function*(input: unknown) {
  const call = yield* decodeComplete(input).pipe(Effect.mapError(invalid))
  const reminders = yield* Protocol.Reminders

  return format(yield* reminders["apple-reminders/complete"](call))
})

export const remove = Effect.fn("AppleRemindersTools.remove")(function*(input: unknown) {
  const call = yield* decodeRemove(input).pipe(Effect.mapError(invalid))
  const reminders = yield* Protocol.Reminders

  return format(yield* reminders["apple-reminders/remove"](call))
})
