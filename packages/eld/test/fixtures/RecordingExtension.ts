import { Effect, Option, Schema } from "effect"
import { Extension, Job, Thread } from "eld"

export const seen: Array<string> = []

export const observed: Array<string> = []

export const attempts = { count: 0 }

const Config = Schema.Struct({
  session: Job.SessionName.pipe(Schema.withDecodingDefaultKey(Effect.succeed(Job.SessionName.make("imessage")))),
  failFirst: Schema.Boolean,
  threads: Schema.Array(Schema.String)
})

export default Extension.make({
  name: "recording",
  channel: "Replies arrive as test messages.",
  config: Config,
  run: Effect.fn(function*(config, eld) {
    attempts.count += 1

    if (config.failFirst && attempts.count === 1) return yield* Effect.fail("first start fails")

    yield* Effect.forEach(
      config.threads,
      (thread) =>
        eld.turn({
          session: config.session,
          thread: Thread.nameOf(thread),
          message: { text: Thread.Text.make(`hi from ${thread}`), images: [] },
          commands: "allowed",
          context: Option.none(),
          onEvent: Option.some((event) => {
            observed.push(`${thread}:${event._tag}:${event.tool}`)
          })
        }),
      { concurrency: "unbounded" }
    )
    seen.push("done")
  }),
  send: Effect.fn(function*(config, notes, to, text) {
    const thread = Thread.nameOf(Option.getOrElse(to, () => "home"))

    seen.push(`sent ${text} to ${thread}`)
    yield* notes.note(config.session, thread, text)
  })
})
