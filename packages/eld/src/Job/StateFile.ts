import { Effect, FileSystem, Schema } from "effect"
import { Home } from "../Home.ts"
import * as State from "./State.ts"

const Json = Schema.fromJsonString(State.State)

class StateFileError extends Schema.TaggedError<StateFileError>()("StateFileError", {
  reason: Schema.String,
  cause: Schema.Defect()
}) {}

export const read = Effect.fn("StateFile.read")(function*() {
  const fs = yield* FileSystem.FileSystem
  const home = yield* Home

  if (!(yield* fs.exists(home.state))) return State.empty

  const text = yield* fs.readFileString(home.state).pipe(
    Effect.mapError((cause) => new StateFileError({ reason: "eld's state can't be read", cause }))
  )

  return yield* Schema.decodeEffect(Json)(text).pipe(Effect.orDie)
})

export const write = Effect.fn("StateFile.write")(function*(state: State.State) {
  const fs = yield* FileSystem.FileSystem
  const home = yield* Home
  const text = yield* Schema.encodeEffect(Json)(state).pipe(Effect.orDie)
  const staged = `${home.state}.tmp`

  yield* fs.writeFileString(staged, text).pipe(
    Effect.andThen(fs.rename(staged, home.state)),
    Effect.mapError((cause) => new StateFileError({ reason: "eld's state can't be written", cause }))
  )
})
