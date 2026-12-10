import { Effect, Schema } from "effect"
import { Extension, Job, Thread } from "eld"

export const steered: Array<string> = []

export default Extension.make({
  name: "steering",
  config: Schema.Struct({
    session: Job.SessionName.pipe(Schema.withDecodingDefaultKey(Effect.succeed(Job.SessionName.make("imessage")))),
    texts: Schema.Array(Schema.String)
  }),
  run: Effect.fn(function*(config, eld) {
    for (const text of config.texts) {
      if (text.startsWith("note:")) {
        yield* eld.note(config.session, Thread.nameOf("a"), Thread.Text.make(text.slice(5)))

        continue
      }

      const did = yield* eld.steer(config.session, Thread.nameOf("a"), { text: Thread.Text.make(text), images: [] })

      steered.push(`${text}: ${did}`)
    }

    steered.push("done")
  }),
  send: () => Effect.void
})
