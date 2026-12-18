import { Effect, FileSystem, Schema } from "effect"
import * as AtomicFile from "../AtomicFile.ts"
import * as FileError from "../FileError.ts"
import { Home } from "../Home.ts"
import * as State from "./State.ts"

const Json = Schema.fromJsonString(State.State)

const writeState = AtomicFile.writeJson(State.State)

export const read = Effect.fn("StateFile.read")(function*() {
  const fs = yield* FileSystem.FileSystem
  const home = yield* Home

  if (!(yield* fs.exists(home.state))) return State.empty

  const text = yield* fs.readFileString(home.state).pipe(
    Effect.mapError(FileError.unreadable(home.state))
  )

  return yield* Schema.decodeEffect(Json)(text).pipe(Effect.orDie)
})

export const write = Effect.fn("StateFile.write")(function*(state: State.State) {
  const home = yield* Home

  yield* writeState(home.state, state)
})
