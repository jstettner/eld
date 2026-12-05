import { Effect, Option, Schema } from "effect"
import { Extension, Thread } from "eld"

export const replies: Array<string> = []

export default Extension.make({
  name: "commands",
  config: Schema.Struct({
    texts: Schema.Array(Schema.String),
    images: Schema.optional(Schema.Array(Thread.Image))
  }),
  run: Effect.fn(function*(config, eld) {
    const images = config.images ?? []

    for (const text of config.texts) {
      replies.push(yield* eld.turn(Thread.nameOf("a"), { text: Thread.Text.make(text), images }, Option.none()))
    }

    replies.push("done")
  }),
  send: () => Effect.void
})
