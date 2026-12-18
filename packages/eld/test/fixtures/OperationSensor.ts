import { Effect, Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import { Extension } from "eld"

export const PACKAGE = Extension.Name.make("ops-sensor")

export const Item = Schema.NonEmptyString.pipe(Schema.brand("OpsSensorItem"))

const Allowed = Schema.NonEmptyString.pipe(Schema.brand("OpsSensorAllowed"))

export class Rejected extends Schema.TaggedError<Rejected>()("Rejected", { item: Item }) {
  override get message(): string {
    return `rejected ${this.item}`
  }
}

export const Rpcs = RpcGroup.make(
  Rpc.make("echo", {
    payload: { item: Item },
    success: Schema.Struct({ echoed: Item }),
    error: Rejected
  })
).prefix("ops-sensor/")

const Config = Schema.Struct({
  allowed: Schema.Array(Allowed)
})

export const seen: Array<string> = []

export default Extension.sensor({
  name: PACKAGE,
  config: Config,
  run: () => Effect.void,
  rpcs: (config) =>
    Extension.rpcs(
      Rpcs,
      Rpcs.toLayer({
        "ops-sensor/echo": ({ item }) => {
          seen.push(item)

          if (!config.allowed.includes(Allowed.make(item))) return Effect.fail(new Rejected({ item }))

          return Effect.succeed({ echoed: Item.make(`ok:${item}`) })
        }
      })
    )
})
