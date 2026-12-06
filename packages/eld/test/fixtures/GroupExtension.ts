import { Effect, Option, Schema } from "effect"
import { Extension, Settings, Thread } from "eld"

export const outcomes: Array<string> = []

export const Step = Schema.TaggedUnion({
  Turn: {
    thread: Thread.Name,
    members: Schema.Array(Settings.PersonName),
    text: Thread.Text,
    commands: Thread.Commands
  },
  Steer: { thread: Thread.Name, text: Thread.Text },
  Hear: { thread: Thread.Name, text: Thread.Text }
})

export default Extension.make({
  name: "group-test",
  channel: "Group messages.",
  config: Schema.Struct({ steps: Schema.Array(Step) }),
  run: Effect.fn(function*(config, eld) {
    for (const step of config.steps) {
      yield* Step.match(step, {
        Turn: ({ thread, members, text, commands }) =>
          eld.groupTurn({ thread, members, message: { text, images: [] }, commands }, Option.none()).pipe(
            Effect.tap((reply) => Effect.sync(() => outcomes.push(`turn:${reply}`))),
            Effect.catchTag(
              "NoGroupSession",
              (error) => Effect.sync(() => outcomes.push(`error:${error._tag}:${error.message}`))
            )
          ),
        Steer: ({ thread, text }) =>
          eld.groupSteer(thread, { text, images: [] }).pipe(
            Effect.tap((did) => Effect.sync(() => outcomes.push(`steer:${text}:${did}`)))
          ),
        Hear: ({ thread, text }) =>
          eld.hear(thread, text).pipe(
            Effect.tap(() => Effect.sync(() => outcomes.push(`hear:${text}`)))
          )
      })
    }

    outcomes.push("done")
  }),
  send: () => Effect.void
})
