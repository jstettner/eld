import { NodeServices } from "@effect/platform-node"
import { Layer, Logger } from "effect"
import { FetchHttpClient } from "effect/http"
import { Home } from "./Home.ts"
import { Pi } from "./Pi.ts"

const logger = Logger.layer([
  Logger.consolePretty({ formatDate: (date) => date.toISOString() }),
  Logger.tracerLogger
])

export const live = Pi.layer.pipe(
  Layer.provideMerge(Home.layer),
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(FetchHttpClient.layer),
  Layer.provideMerge(logger)
)
