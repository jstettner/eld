import { Effect, Schema } from "effect"
import { Extension, Time } from "eld"
import * as Kind from "eld/Signal/Kind"
import * as Signal from "eld/Signal/Signal"

export const outcomes: Array<string> = []

const Config = Schema.Struct({ kind: Schema.String })

export default Extension.sensor({
  name: "recording",
  config: Config,
  run: Effect.fn(function*(config, sensing) {
    const emitted = yield* sensing.emit({ kind: Kind.Kind.make(config.kind), at: Time.EpochMillis.make(0) }).pipe(
      Effect.match({ onFailure: (error) => error._tag, onSuccess: (signal) => `emitted ${signal.kind}` })
    )

    const cancelled = yield* sensing.cancel(Kind.Kind.make("other/kind"), Signal.Key.make("k")).pipe(
      Effect.match({ onFailure: (error) => error._tag, onSuccess: () => "cancelled" })
    )

    outcomes.push(`${emitted} into ${sensing.storage}`, `cancel other/kind: ${cancelled}`)
  })
})
