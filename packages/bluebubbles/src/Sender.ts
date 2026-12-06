import { Effect, Option } from "effect"
import type * as Client from "./Client.ts"
import type * as Config from "./Config.ts"
import type * as Outbound from "./Outbound.ts"
import * as Shortcut from "./Shortcut.ts"
import type * as Wire from "./Wire.ts"

type Send = (
  target: Outbound.Target,
  text: Outbound.Message
) => Effect.Effect<void, Client.ClientError | Shortcut.ShortcutError>

export const make = Effect.fn("Sender.make")(function*(
  config: Config.Config,
  bluebubbles: (chat: Wire.ChatGuid, text: Outbound.Message) => Effect.Effect<void, Client.ClientError>
) {
  return yield* Option.match(Option.fromNullishOr(config.shortcut), {
    onNone: () => Effect.succeed<Send>((target, text) => bluebubbles(target.chat, text)),
    onSome: (name) => Shortcut.make(name).pipe(Effect.map((shortcut): Send => shortcut.send))
  })
})
