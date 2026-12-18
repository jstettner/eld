#!/usr/bin/env node
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Effect, Layer } from "effect"
import { Command } from "effect/cli"
import { Home } from "eld/Home"
import * as Relay from "eld/Relay"
import manifest from "../package.json" with { type: "json" }
import { appleReminders } from "./Cli.ts"
import * as Client from "./Client.ts"
import * as Helper from "./Helper.ts"
import * as Protocol from "./Protocol.ts"

const authorizer = Layer.unwrap(Effect.map(Helper.configuredPath(), Client.authorizer))

const live = Layer.mergeAll(
  Protocol.Reminders.layer.pipe(Layer.provide(Relay.protocol)),
  authorizer
).pipe(
  Layer.provideMerge(Home.layer),
  Layer.provideMerge(NodeServices.layer)
)

appleReminders.pipe(Command.run({ version: manifest.version }), Effect.provide(live), NodeRuntime.runMain)
