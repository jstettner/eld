import { Effect, Layer, Option } from "effect"
import { Extension } from "eld"
import * as Client from "./Client.ts"
import * as Config from "./Config.ts"
import * as Helper from "./Helper.ts"
import * as Operations from "./Operations.ts"
import * as Protocol from "./Protocol.ts"
import * as Watch from "./Watch.ts"

const clientFor = (config: Config.Config) =>
  Layer.unwrap(Effect.map(Helper.resolvePath(Option.fromNullishOr(config.helper)), Client.make))

export default Extension.sensor({
  name: Config.NAME,
  config: Config.Config,
  run: (config, sensing) => Watch.run(config, sensing).pipe(Effect.provide(clientFor(config))),
  rpcs: (config) => Extension.rpcs(Protocol.Rpcs, Operations.handlers(config).pipe(Layer.provide(clientFor(config))))
})
