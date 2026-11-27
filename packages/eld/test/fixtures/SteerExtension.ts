import { Effect, Schema } from "effect"
import { Extension, Thread } from "eld"

export const steered: Array<string> = []

export default Extension.make({
  name: "steering",
  config: Schema.Struct({ texts: Schema.Array(Schema.String) }),
  run: Effect.fn(function*(config, eld) {
    for (const text of config.texts) {
      const did = yield* eld.steer(Thread.nameOf("a"), Thread.Text.make(text))

      steered.push(`${text}: ${did}`)
    }

    steered.push("done")
  }),
  send: () => Effect.void
})
