import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Option, Result, Schema } from "effect"
import * as Config from "../src/Config.ts"
import * as Errors from "../src/Errors.ts"
import * as Wire from "../src/Wire.ts"
import { makeHome } from "./helpers.ts"

const decode = Schema.decodeUnknownSync(Config.Config)

const decodeResult = Schema.decodeUnknownResult(Config.Config)

describe("Config", () => {
  it("defaults pollEvery to 2 minutes and debounce to 3 minutes, and accepts multiple lists and an absolute helper path", () => {
    expect(decode({ lists: ["Today"] })).toEqual({ lists: ["Today"], pollEvery: 2, debounce: 3 })
    expect(decode({ lists: ["Work", "Groceries"], pollEvery: 10, debounce: 5, helper: "/usr/local/bin/helper" }))
      .toEqual({
        lists: ["Work", "Groceries"],
        pollEvery: 10,
        debounce: 5,
        helper: "/usr/local/bin/helper"
      })
  })

  it.each([
    ["empty lists", { lists: [] }],
    ["empty list name", { lists: [""] }],
    ["non-positive pollEvery", { lists: ["Today"], pollEvery: 0 }],
    ["non-positive debounce", { lists: ["Today"], debounce: 0 }],
    ["relative helper path", { lists: ["Today"], helper: "bin/helper" }]
  ])("rejects %s", (_, input) => {
    expect(Result.isFailure(decodeResult(input))).toBe(true)
  })

  it("enforces list allowlist membership in allows and selectLists", () => {
    const config = decode({ lists: ["Today", "Groceries"] })

    expect(Config.allows(config, Wire.ListName.make("Today"))).toBe(true)
    expect(Config.allows(config, Wire.ListName.make("Personal"))).toBe(false)
    expect(Config.selectLists(config, Option.none())).toEqual(Result.succeed(["Today", "Groceries"]))
    expect(Config.selectLists(config, Option.some(Wire.ListName.make("Groceries")))).toEqual(
      Result.succeed(["Groceries"])
    )
    expect(Config.selectLists(config, Option.some(Wire.ListName.make("Personal")))).toEqual(
      Result.fail(Errors.fail(new Errors.ListNotAllowed({ list: Wire.ListName.make("Personal") })))
    )
  })

  it.effect("reads config from eld.json and fails with NotConfigured when missing or invalid", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const { home, layer } = yield* makeHome()

      expect(yield* Config.read().pipe(Effect.provide(layer), Effect.flip)).toEqual(
        Errors.fail(new Errors.NotConfigured({}))
      )

      yield* fs.writeFileString(
        home.settings,
        JSON.stringify({ packages: { [Config.NAME]: { config: { lists: ["Today"], pollEvery: 15 } } } })
      )
      expect(yield* Config.read().pipe(Effect.provide(layer))).toEqual({ lists: ["Today"], pollEvery: 15, debounce: 3 })

      yield* fs.writeFileString(
        home.settings,
        JSON.stringify({ packages: { [Config.NAME]: { config: { pollEvery: 5 } } } })
      )
      expect(yield* Config.read().pipe(Effect.provide(layer), Effect.flip)).toEqual(
        Errors.fail(new Errors.NotConfigured({}))
      )
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
