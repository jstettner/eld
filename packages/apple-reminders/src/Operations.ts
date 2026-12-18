import { Clock, Effect, Option, Result } from "effect"
import { Extension, Time } from "eld"
import * as Client from "./Client.ts"
import * as Config from "./Config.ts"
import * as Errors from "./Errors.ts"
import * as OwnWrites from "./OwnWrites.ts"
import * as Protocol from "./Protocol.ts"
import * as Wire from "./Wire.ts"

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

const list = Effect.fn("Operations.list")(function*(
  config: Config.Config,
  requested: Option.Option<Wire.ListName>,
  includeCompleted: Wire.IncludeCompleted
) {
  const client = yield* Client.Client
  const configured = yield* Effect.fromResult(Config.selectLists(config, requested))

  const listings = yield* Effect.forEach(configured, (name) =>
    client.list({
      list: name,
      includeCompleted: includeCompleted ? includeCompleted : undefined
    }))

  return {
    lists: configured,
    reminders: listings.flatMap((each) => each.reminders)
  }
})

const add = Effect.fn("Operations.add")(function*(
  config: Config.Config,
  requested: Option.Option<Wire.ListName>,
  fields: Omit<Wire.NewReminder, "list">
) {
  const target = yield* Effect.fromResult(resolveList(config, requested))
  const client = yield* Client.Client
  const storage = yield* Extension.storage(Config.NAME)
  const created = yield* client.add({ list: target, ...fields })
  const now = Time.EpochMillis.make(yield* Clock.currentTimeMillis)

  yield* OwnWrites.record(storage, created.id, "added", now)

  return created
})

const update = Effect.fn("Operations.update")(function*(
  config: Config.Config,
  requested: Option.Option<Wire.ListName>,
  id: Wire.ReminderId,
  fields: Omit<Wire.ReminderPatch, "list" | "id">
) {
  const target = yield* Effect.fromResult(resolveList(config, requested))
  const client = yield* Client.Client
  const storage = yield* Extension.storage(Config.NAME)

  return yield* OwnWrites.recordAround(
    storage,
    id,
    "updated",
    client.update({ list: target, id, ...fields }),
    (result) => result.id
  )
})

const complete = Effect.fn("Operations.complete")(function*(
  config: Config.Config,
  requested: Option.Option<Wire.ListName>,
  id: Wire.ReminderId,
  completed: Wire.Completed
) {
  const target = yield* Effect.fromResult(resolveList(config, requested))
  const client = yield* Client.Client
  const storage = yield* Extension.storage(Config.NAME)

  return yield* OwnWrites.recordAround(
    storage,
    id,
    completed ? "completed" : "updated",
    client.complete({ list: target, id, completed }),
    (result) => result.id
  )
})

const remove = Effect.fn("Operations.remove")(function*(
  config: Config.Config,
  requested: Option.Option<Wire.ListName>,
  id: Wire.ReminderId
) {
  const target = yield* Effect.fromResult(resolveList(config, requested))
  const client = yield* Client.Client

  return yield* client.remove({ list: target, id })
})

export const handlers = (config: Config.Config) =>
  Protocol.Rpcs.toLayer({
    "apple-reminders/lists": () => Effect.flatMap(Client.Client, (client) => client.lists),
    "apple-reminders/list": (input) =>
      list(
        config,
        Option.fromNullishOr(input.list),
        input.includeCompleted ?? Wire.IncludeCompleted.make(false)
      ),
    "apple-reminders/add": ({ list: target, ...fields }) => add(config, Option.fromNullishOr(target), fields),
    "apple-reminders/update": ({ id, list: target, ...fields }) =>
      update(config, Option.fromNullishOr(target), id, fields),
    "apple-reminders/complete": ({ id, list: target, completed }) =>
      complete(
        config,
        Option.fromNullishOr(target),
        id,
        completed ?? Wire.Completed.make(true)
      ),
    "apple-reminders/remove": ({ id, list: target }) => remove(config, Option.fromNullishOr(target), id)
  })
