import { Effect, Option } from "effect"
import { Extension } from "eld"
import * as Client from "./Client.ts"
import * as Config from "./Config.ts"
import * as Helper from "./Helper.ts"
import * as Watch from "./Watch.ts"

export default Extension.sensor({
  name: Config.NAME,
  config: Config.Config,
  run: (config, sensing) =>
    Effect.gen(function*() {
      const helper = yield* Helper.resolvePath(Option.fromNullishOr(config.helper))

      return yield* Watch.run(config, sensing).pipe(Effect.provide(Client.make(helper)))
    })
})
