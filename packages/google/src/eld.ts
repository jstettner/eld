import { Effect, Layer } from "effect"
import { Extension } from "eld"
import { Auth, Endpoints } from "./Auth.ts"
import * as Watch from "./Watch.ts"

const google = Layer.provideMerge(Auth.layer, Endpoints.layer)

export default Extension.sensor({
  name: "google",
  config: Watch.Config,
  run: (config, sensing) => Watch.run(config, sensing).pipe(Effect.provide(google))
})
