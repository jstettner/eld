import { Effect, Option, Schema } from "effect"
import { Extension, Thread } from "eld"
import * as Client from "./Client.ts"
import * as Config from "./Config.ts"
import * as Listener from "./Listener.ts"
import * as Outbound from "./Outbound.ts"
import * as Sender from "./Sender.ts"

class NotAllowed extends Schema.TaggedError<NotAllowed>()("NotAllowed", { to: Extension.Recipient }) {
  override get message(): string {
    return `${this.to} isn't on the allowlist, so eld won't text it`
  }
}

const decodeHandle = Schema.decodeUnknownOption(Config.Handle)

const recipient = (config: Config.Config, to: Option.Option<Extension.Recipient>) =>
  Option.match(to, {
    onNone: () => Effect.succeed(config.owner),
    onSome: (raw) =>
      decodeHandle(raw).pipe(
        Option.filter((handle) => config.allow.includes(handle)),
        Effect.fromOption,
        Effect.mapError(() => new NotAllowed({ to: raw }))
      )
  })

export default Extension.make({
  name: "bluebubbles",
  channel:
    "Your reply is sent as an iMessage, in plain text: markdown is removed, so don't rely on it for structure. Long replies are split into several texts. In group chats, each message starts with who sent it in brackets. When someone replies to a particular text, their message starts with which one, in brackets. A tapback (a heart, a thumbs up) in a direct chat reaches you as a bracketed line saying what they reacted to: it rarely needs an answer, and an empty reply sends nothing.",
  config: Config.Config,
  run: Listener.listen,
  send: Effect.fn("BlueBubbles.send")(function*(config, notes, to, text) {
    const handle = yield* recipient(config, to)
    const client = yield* Client.make(config)

    const send = yield* Sender.make(config, client.send)

    yield* send(Outbound.direct(handle), text)
    yield* notes.note(config.session, Thread.nameOf(handle), text)
  })
})
