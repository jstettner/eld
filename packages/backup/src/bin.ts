#!/usr/bin/env node
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Effect, Layer } from "effect"
import { Command } from "effect/cli"
import { Home } from "eld/Home"
import manifest from "../package.json" with { type: "json" }
import { backup } from "./Cli.ts"

const live = Home.layer.pipe(Layer.provideMerge(NodeServices.layer))

backup.pipe(Command.run({ version: manifest.version }), Effect.provide(live), NodeRuntime.runMain)
