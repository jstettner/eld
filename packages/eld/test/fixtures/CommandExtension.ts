import { Effect, Option, Schema } from "effect"
import { Extension, Thread } from "eld"

export const replies: Array<string> = []

export default Extension.make({
  name: "commands",
  config: Schema.Struct({ texts: Schema.Array(Schema.String) }),
  run: Effect.fn(function*(config, eld) {
    for (const text of config.texts) {
      replies.push(yield* eld.turn(Thread.nameOf("a"), Thread.Text.make(text), Option.none()))
    }

    replies.push("done")
  }),
  send: () => Effect.void
})
