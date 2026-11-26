import { Effect, FileSystem, Schema } from "effect"
import * as FileError from "../FileError.ts"
import { Home } from "../Home.ts"
import * as Settings from "./Settings.ts"

const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(Settings.Settings), { onExcessProperty: "error" })

export const read = Effect.fn("SettingsFile.read")(function*() {
  const fs = yield* FileSystem.FileSystem
  const home = yield* Home

  if (!(yield* fs.exists(home.settings).pipe(Effect.mapError(FileError.unreadable(home.settings))))) {
    return Settings.empty
  }

  const text = yield* fs.readFileString(home.settings).pipe(
    Effect.mapError(FileError.unreadable(home.settings))
  )

  return yield* decode(text).pipe(
    Effect.mapError((error) => FileError.invalid(home.settings, error.message))
  )
})
