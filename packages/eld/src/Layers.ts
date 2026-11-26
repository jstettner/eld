import { NodeServices } from "@effect/platform-node"
import { Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { Home } from "./Home.ts"
import { Pi } from "./Pi.ts"

export const live = Pi.layer.pipe(
  Layer.provideMerge(Home.layer),
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(FetchHttpClient.layer)
)
