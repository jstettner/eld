#!/usr/bin/env node
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { DateTime, Effect, Layer } from "effect"
import { Command } from "effect/cli"
import { FetchHttpClient } from "effect/http"
import { Home } from "eld/Home"
import manifest from "../package.json" with { type: "json" }
import { Auth, Endpoints } from "./Auth.ts"
import { google } from "./Cli.ts"

const live = Auth.layer.pipe(
  Layer.provideMerge(Endpoints.layer),
  Layer.provideMerge(DateTime.layerCurrentZoneLocal),
  Layer.provideMerge(Home.layer),
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(FetchHttpClient.layer)
)

google.pipe(Command.run({ version: manifest.version }), Effect.provide(live), NodeRuntime.runMain)
