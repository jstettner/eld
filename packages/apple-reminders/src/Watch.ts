import { Clock, Effect, FileSystem, Option, Path, Record, Schema } from "effect"
import { Time } from "eld"
import * as AtomicFile from "eld/AtomicFile"
import type * as Extension from "eld/Extension"
import * as FileError from "eld/FileError"
import { type Directory, File } from "eld/Paths"
import * as Client from "./Client.ts"
import type * as Config from "./Config.ts"
import * as OwnWrites from "./OwnWrites.ts"
import * as State from "./State.ts"
import * as Wire from "./Wire.ts"

const StateJson = Schema.fromJsonString(State.State)

const writeState = AtomicFile.writeJson(State.State)

const FILE = "watch.json"

const read = Effect.fn("Watch.read")(function*(storage: Directory) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = path.join(storage, FILE)

  if (!(yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false)))) return State.empty

  const text = yield* fs.readFileString(file).pipe(Effect.mapError(FileError.unreadable(file)))

  return yield* Schema.decodeEffect(StateJson)(text).pipe(Effect.orDie)
})

const write = Effect.fn("Watch.write")(function*(storage: Directory, state: State.State) {
  const path = yield* Path.Path

  yield* writeState(File.make(path.join(storage, FILE)), state)
})

const now = Effect.map(Clock.currentTimeMillis, Time.EpochMillis.make)

const pollList = Effect.fn("Watch.pollList")(function*(
  list: Wire.ListName,
  debounce: Time.Minutes,
  sensing: Extension.Sensing
) {
  const client = yield* Client.Client
  const state = yield* read(sensing.storage)
  const previous = Record.get(state.lists, list)
  const pollStart = yield* now
  const listing = yield* client.list({ list, includeCompleted: Wire.IncludeCompleted.make(true) })
  const ownWrites = yield* OwnWrites.all(sensing.storage)
  const { signals, cancellations, next } = State.diff(previous, list, listing.reminders, ownWrites, pollStart, debounce)

  yield* Effect.forEach(cancellations, ({ kind, key }) => sensing.cancel(kind, key), { discard: true })
  yield* Effect.forEach(signals, sensing.emit, { discard: true })
  yield* write(sensing.storage, { ...state, lists: { ...state.lists, [list]: next } })

  if (Option.isNone(previous)) {
    yield* Effect.logInfo("watching reminders list from now").pipe(Effect.annotateLogs({ list }))
  } else if (signals.length > 0 || cancellations.length > 0) {
    yield* Effect.logInfo("reminders changed").pipe(
      Effect.annotateLogs({ list, count: signals.length, cancelled: cancellations.length })
    )
  }
})

const pollOnce = Effect.fn("Watch.pollOnce")(function*(config: Config.Config, sensing: Extension.Sensing) {
  yield* Effect.forEach(
    config.lists,
    (list) =>
      pollList(list, config.debounce, sensing).pipe(
        Effect.catch((error) =>
          Effect.logWarning("reminders poll failed").pipe(Effect.annotateLogs({ list, reason: error.message }))
        )
      ),
    { discard: true }
  )
})

export const run = Effect.fn("Watch.run")(function*(config: Config.Config, sensing: Extension.Sensing) {
  return yield* pollOnce(config, sensing).pipe(
    Effect.andThen(Effect.sleep(`${config.pollEvery} minutes`)),
    Effect.forever
  )
})
