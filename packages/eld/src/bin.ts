#!/usr/bin/env node
import { NodeRuntime } from "@effect/platform-node"
import { Effect } from "effect"
import { Command } from "effect/cli"
import manifest from "../package.json" with { type: "json" }
import { eld } from "./Cli.ts"
import * as Layers from "./Layers.ts"

eld.pipe(Command.run({ version: manifest.version }), Effect.provide(Layers.live), NodeRuntime.runMain)
