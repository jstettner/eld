import { Effect, Option, Schema } from "effect"
import { Extension, Thread } from "eld"

export const seen: Array<string> = []

export const observed: Array<string> = []

export const attempts = { count: 0 }

const Config = Schema.Struct({ failFirst: Schema.Boolean, threads: Schema.Array(Schema.String) })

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
        eld.turn(
          Thread.nameOf(thread),
          { text: Thread.Text.make(`hi from ${thread}`), images: [] },
          Option.some((event) => {
            observed.push(`${thread}:${event._tag}:${event.tool}`)
          })
        ),
      { concurrency: "unbounded" }
    )
    seen.push("done")
  }),
  send: Effect.fn(function*(_config, notes, to, text) {
    const thread = Thread.nameOf(Option.getOrElse(to, () => "home"))

    seen.push(`sent ${text} to ${thread}`)
    yield* notes.note(thread, text)
  })
})
