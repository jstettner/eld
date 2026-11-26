import { Effect, Schema } from "effect"
import { Extension } from "eld"

const Config = Schema.Struct({
  password: Schema.RedactedFromValue(Schema.NonEmptyString),
  people: Schema.Array(Schema.Struct({ name: Schema.String, token: Schema.RedactedFromValue(Schema.String) })),
  home: Schema.String
})

export default Extension.make({
  name: "secret",
  config: Config,
  run: () => Effect.void,
  send: () => Effect.void
})
