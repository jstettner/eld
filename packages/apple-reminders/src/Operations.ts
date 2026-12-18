import { Clock, Effect, Option, Result } from "effect"
import { Extension, Time } from "eld"
import * as Client from "./Client.ts"
import * as Config from "./Config.ts"
import * as Errors from "./Errors.ts"
import * as OwnWrites from "./OwnWrites.ts"
import type * as Wire from "./Wire.ts"

type AddFields = Omit<Wire.NewReminder, "list">

type UpdateFields = Omit<Wire.ReminderPatch, "list" | "id">

const resolveList = (
  config: Config.Config,
  requested: Option.Option<Wire.ListName>
): Result.Result<Wire.ListName, Errors.AppleRemindersError> =>
  Option.match(requested, {
    onNone: () => Result.succeed(config.lists[0]),
    onSome: (list) =>
      Config.allows(config, list)
        ? Result.succeed(list)
        : Result.fail(Errors.fail(new Errors.ListNotAllowed({ list })))
  })

const targetList = Effect.fn("Operations.targetList")(function*(requested: Option.Option<Wire.ListName>) {
  const config = yield* Config.read()

  return yield* Effect.fromResult(resolveList(config, requested))
})

export const list = Effect.fn("Operations.list")(function*(
  requested: Option.Option<Wire.ListName>,
  includeCompleted: Wire.IncludeCompleted
) {
  const config = yield* Config.read()
  const client = yield* Client.Client
  const lists = yield* Effect.fromResult(Config.selectLists(config, requested))

  const listings = yield* Effect.forEach(lists, (name) =>
    client.list({
      list: name,
      includeCompleted: includeCompleted ? includeCompleted : undefined
    }))

  return {
    lists,
    reminders: listings.flatMap((each) => each.reminders)
  }
})

export const add = Effect.fn("Operations.add")(function*(
  requested: Option.Option<Wire.ListName>,
  fields: AddFields
) {
  const target = yield* targetList(requested)
  const client = yield* Client.Client
  const storage = yield* Extension.storage(Config.NAME)
  const created = yield* client.add({ list: target, ...fields })
  const now = Time.EpochMillis.make(yield* Clock.currentTimeMillis)

  yield* OwnWrites.record(storage, created.id, "added", now)

  return created
})

const recordAround = (
  id: Wire.ReminderId,
  action: OwnWrites.Action,
  run: Effect.Effect<Wire.Reminder, Errors.AppleRemindersError>
) =>
  Effect.gen(function*() {
    const storage = yield* Extension.storage(Config.NAME)
    const at = Time.EpochMillis.make(yield* Clock.currentTimeMillis)

    yield* OwnWrites.record(storage, id, action, at)

    const result = yield* run

    if (result.id !== id) yield* OwnWrites.record(storage, result.id, action, at)

    return result
  })

export const update = Effect.fn("Operations.update")(function*(
  requested: Option.Option<Wire.ListName>,
  id: Wire.ReminderId,
  fields: UpdateFields
) {
  const target = yield* targetList(requested)
  const client = yield* Client.Client

  return yield* recordAround(id, "updated", client.update({ list: target, id, ...fields }))
})

export const complete = Effect.fn("Operations.complete")(function*(
  requested: Option.Option<Wire.ListName>,
  id: Wire.ReminderId,
  completed: Wire.Completed
) {
  const target = yield* targetList(requested)
  const client = yield* Client.Client

  return yield* recordAround(
    id,
    completed ? "completed" : "updated",
    client.complete({ list: target, id, completed })
  )
})

export const remove = Effect.fn("Operations.remove")(function*(
  requested: Option.Option<Wire.ListName>,
  id: Wire.ReminderId
) {
  const target = yield* targetList(requested)
  const client = yield* Client.Client

  return yield* client.remove({ list: target, id })
})
