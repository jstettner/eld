#!/usr/bin/env node
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Effect, Layer } from "effect"
import { Command } from "effect/cli"
import { Home } from "eld/Home"
import manifest from "../package.json" with { type: "json" }
import { appleReminders } from "./Cli.ts"
import * as Client from "./Client.ts"
import * as Helper from "./Helper.ts"

const client = Layer.unwrap(Effect.map(Helper.configuredPath(), Client.make))

const live = client.pipe(
  Layer.provideMerge(Home.layer),
  Layer.provideMerge(NodeServices.layer)
)

appleReminders.pipe(Command.run({ version: manifest.version }), Effect.provide(live), NodeRuntime.runMain)
