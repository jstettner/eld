import { Effect, Option, Schema } from "effect"
import { Extension, Job, Thread } from "eld"

export const outcomes: Array<string> = []

export const Step = Schema.TaggedUnion({
  Turn: {
    session: Job.SessionName,
    thread: Thread.Name,
    context: Schema.optional(Extension.Channel),
    text: Thread.Text,
    commands: Thread.Commands
  },
  Steer: { session: Job.SessionName, thread: Thread.Name, text: Thread.Text },
  Hear: { session: Job.SessionName, thread: Thread.Name, text: Thread.Text }
})

export default Extension.make({
  name: "group-test",
  channel: "Group messages.",
  config: Schema.Struct({ steps: Schema.Array(Step) }),
  run: Effect.fn(function*(config, eld) {
    for (const step of config.steps) {
      yield* Step.match(step, {
        Turn: ({ session, thread, context, text, commands }) =>
          eld.turn({
            session,
            thread,
            message: { text, images: [] },
            commands,
            context: Option.fromNullishOr(context),
            onEvent: Option.none()
          }).pipe(
            Effect.tap((reply) => Effect.sync(() => outcomes.push(`turn:${reply}`))),
            Effect.catchTag(
              "BadSession",
              (error) => Effect.sync(() => outcomes.push(`error:${error._tag}:${error.message}`))
            )
          ),
        Steer: ({ session, thread, text }) =>
          eld.steer(session, thread, { text, images: [] }).pipe(
            Effect.tap((did) => Effect.sync(() => outcomes.push(`steer:${text}:${did}`)))
          ),
        Hear: ({ session, thread, text }) =>
          eld.hear(session, thread, text).pipe(
            Effect.tap(() => Effect.sync(() => outcomes.push(`hear:${text}`)))
          )
      })
    }

    outcomes.push("done")
  }),
  send: () => Effect.void
})
