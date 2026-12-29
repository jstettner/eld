#!/usr/bin/env node
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Cause, Effect, Layer, Logger } from "effect"
import { Home } from "./Home.ts"
import * as Interactive from "./Interactive.ts"

const live = Home.layer.pipe(
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(Layer.succeed(Logger.LogToStderr, true))
)

Interactive.passthrough(process.argv.slice(2)).pipe(
  Effect.tapCause((cause) => (Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError(cause))),
  Effect.provide(live),
  NodeRuntime.runMain({ disableErrorReporting: true })
)
