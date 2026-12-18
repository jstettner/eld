import { Effect, FileSystem, Record, Redacted, Schema } from "effect"
import * as AtomicFile from "../AtomicFile.ts"
import * as FileError from "../FileError.ts"
import { Home } from "../Home.ts"
import * as Secrets from "./Secrets.ts"

const file = Schema.fromJsonString(Secrets.Secrets)

const decode = Schema.decodeUnknownEffect(file, { onExcessProperty: "error" })

const writeSecrets = AtomicFile.writePrivateJson(Secrets.Secrets)

export const read = Effect.fn("SecretsFile.read")(function*() {
  const fs = yield* FileSystem.FileSystem
  const home = yield* Home

  if (!(yield* fs.exists(home.secrets).pipe(Effect.mapError(FileError.unreadable(home.secrets))))) {
    return Secrets.empty
  }

  const text = yield* fs.readFileString(home.secrets).pipe(Effect.mapError(FileError.unreadable(home.secrets)))

  return yield* decode(text).pipe(
    Effect.mapError(() => FileError.invalid(home.secrets, "it must map secret names to non-empty text values"))
  )
})

const write = Effect.fn("SecretsFile.write")(function*(secrets: Secrets.Secrets) {
  const home = yield* Home

  yield* writeSecrets(home.secrets, secrets)
})

export const set = Effect.fn("SecretsFile.set")(function*(name: Secrets.Name, value: Redacted.Redacted<string>) {
  const secrets = yield* read()

  yield* write({ ...secrets, [name]: value })
})

export const remove = Effect.fn("SecretsFile.remove")(function*(name: Secrets.Name) {
  yield* write(Record.remove(yield* read(), name))
})

export const names = read().pipe(Effect.map(Record.keys))
