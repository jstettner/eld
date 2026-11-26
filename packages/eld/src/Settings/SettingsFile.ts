import { Effect, FileSystem, Schema } from "effect"
import { Home } from "../Home.ts"
import * as Settings from "./Settings.ts"

const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(Settings.Settings), { onExcessProperty: "error" })

class SettingsError extends Schema.TaggedError<SettingsError>()("SettingsError", {
  reason: Schema.String
}) {}

export const read = Effect.fn("SettingsFile.read")(function*() {
  const fs = yield* FileSystem.FileSystem
  const home = yield* Home

  if (!(yield* fs.exists(home.settings))) return Settings.empty

  const text = yield* fs.readFileString(home.settings).pipe(
    Effect.mapError(() => new SettingsError({ reason: "eld.json can't be read" }))
  )

  return yield* decode(text).pipe(
    Effect.mapError((error) => new SettingsError({ reason: `eld.json is invalid: ${error.message}` }))
  )
})
