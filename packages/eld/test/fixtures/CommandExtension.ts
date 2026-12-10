import { Effect, Option, Schema } from "effect"
import { Extension, Job, Thread } from "eld"

export const replies: Array<string> = []

export default Extension.make({
  name: "commands",
  config: Schema.Struct({
    session: Job.SessionName.pipe(Schema.withDecodingDefaultKey(Effect.succeed(Job.SessionName.make("imessage")))),
    texts: Schema.Array(Schema.String),
    images: Schema.optional(Schema.Array(Thread.Image))
  }),
  run: Effect.fn(function*(config, eld) {
    const images = config.images ?? []

    for (const text of config.texts) {
      replies.push(
        yield* eld.turn({
          session: config.session,
          thread: Thread.nameOf("a"),
          message: { text: Thread.Text.make(text), images },
          commands: "allowed",
          context: Option.none(),
          onEvent: Option.none()
        })
      )
    }

    replies.push("done")
  }),
  send: () => Effect.void
})
