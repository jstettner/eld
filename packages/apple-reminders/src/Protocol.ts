import { Context, Layer, Schema } from "effect"
import { Rpc, RpcClient, type RpcClientError, RpcGroup } from "effect/rpc"
import * as FileError from "eld/FileError"
import * as Errors from "./Errors.ts"
import * as Wire from "./Wire.ts"

export const ListCall = Schema.Struct({
  list: Schema.optional(Wire.ListName),
  includeCompleted: Schema.optional(Wire.IncludeCompleted)
}).annotate({ identifier: "AppleRemindersListCall" })

export const AddCall = Schema.Struct({
  title: Wire.Title,
  list: Schema.optional(Wire.ListName),
  notes: Schema.optional(Wire.Notes),
  url: Schema.optional(Wire.Url),
  due: Schema.optional(Wire.Due),
  priority: Schema.optional(Wire.Priority)
}).annotate({ identifier: "AppleRemindersAddCall" })

export const UpdateCall = Schema.Struct({
  id: Wire.ReminderId,
  list: Schema.optional(Wire.ListName),
  title: Schema.optional(Wire.Title),
  notes: Schema.optional(Schema.NullOr(Wire.Notes)),
  url: Schema.optional(Schema.NullOr(Wire.Url)),
  due: Schema.optional(Schema.NullOr(Wire.Due)),
  priority: Schema.optional(Wire.Priority)
}).annotate({ identifier: "AppleRemindersUpdateCall" })

export const CompleteCall = Schema.Struct({
  id: Wire.ReminderId,
  list: Schema.optional(Wire.ListName),
  completed: Schema.optional(Wire.Completed)
}).annotate({ identifier: "AppleRemindersCompleteCall" })

export const RemoveCall = Schema.Struct({
  id: Wire.ReminderId,
  list: Schema.optional(Wire.ListName)
}).annotate({ identifier: "AppleRemindersRemoveCall" })

const ListResult = Schema.Struct({
  lists: Schema.Array(Wire.ListName),
  reminders: Schema.Array(Wire.Reminder)
}).annotate({ identifier: "AppleRemindersListResult" })

const OperationError = Schema.Union([Errors.AppleRemindersError, FileError.FileError])

export const Rpcs = RpcGroup.make(
  Rpc.make("lists", {
    success: Wire.Lists,
    error: OperationError
  }),
  Rpc.make("list", {
    payload: ListCall,
    success: ListResult,
    error: OperationError
  }),
  Rpc.make("add", {
    payload: AddCall,
    success: Wire.Reminder,
    error: OperationError
  }),
  Rpc.make("update", {
    payload: UpdateCall,
    success: Wire.Reminder,
    error: OperationError
  }),
  Rpc.make("complete", {
    payload: CompleteCall,
    success: Wire.Reminder,
    error: OperationError
  }),
  Rpc.make("remove", {
    payload: RemoveCall,
    success: Wire.Removed,
    error: OperationError
  })
).prefix("apple-reminders/")

export class Reminders extends Context.Service<
  Reminders,
  RpcClient.RpcClient<RpcGroup.Rpcs<typeof Rpcs>, RpcClientError.RpcClientError>
>()("AppleReminders") {
  static readonly layer = Layer.effect(Reminders, RpcClient.make(Rpcs))
}
