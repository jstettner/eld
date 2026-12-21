import { Effect, FileSystem, Result, Schema } from "effect"
import * as FileError from "../FileError.ts"
import { Home } from "../Home.ts"
import * as Secrets from "../Secrets/Secrets.ts"
import * as SecretsFile from "../Secrets/SecretsFile.ts"
import * as Settings from "./Settings.ts"

const decode = Schema.decodeUnknownEffect(Settings.Settings, { onExcessProperty: "error" })

export const read = Effect.fn("SettingsFile.read")(function*() {
  const fs = yield* FileSystem.FileSystem
  const home = yield* Home

  if (!(yield* fs.exists(home.settings).pipe(Effect.mapError(FileError.unreadable(home.settings))))) {
    return Settings.empty
  }

  const text = yield* fs.readFileString(home.settings).pipe(
    Effect.mapError(FileError.unreadable(home.settings))
  )

  const resolved = yield* Result.match(Secrets.resolveJson(text, yield* SecretsFile.read()), {
    onSuccess: Effect.succeed,
    onFailure: Secrets.ResolveFailure.match({
      InvalidJson: ({ message }) => Effect.fail(FileError.invalid(home.settings, message)),
      MissingSecrets: ({ names }) =>
        Effect.fail(
          FileError.invalid(
            home.settings,
            `it refers to ${
              names.map((name) => `the secret ${name}`).join(", ")
            }, which ${home.secrets} doesn't have; set it with \`eld secret set <name>\``
          )
        )
    })
  })

  return yield* decode(resolved).pipe(
    Effect.mapError((error) => FileError.invalid(home.settings, error.message))
  )
})
