import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { ConfigProvider, Effect, FileSystem, Layer, Option, Path, Redacted, Result, Schema } from "effect"
import * as Extension from "../src/Extension.ts"
import { Home } from "../src/Home.ts"

const SampleConfig = Schema.Struct({
  endpoint: Schema.NonEmptyString,
  token: Schema.RedactedFromValue(Schema.NonEmptyString)
}).annotate({ identifier: "SampleSensorConfig" })

const sample = Extension.sensor({
  name: "sample",
  config: SampleConfig,
  run: () => Effect.void
})

const withHome = (root: string) =>
  Home.layer.pipe(
    Layer.provideMerge(NodeServices.layer),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ ELD_HOME: root })))
  )

describe("Extension.sensor", () => {
  it("produces a sensor recognized by isSensor", () => {
    expect(Extension.isSensor(sample)).toBe(true)
    expect(sample.name).toBe("sample")
  })

  it.effect("redacts literal secrets in config while keeping non-secret fields", () =>
    Effect.gen(function*() {
      const redacted = yield* sample.redact(
        Extension.ExtensionConfig.make({ endpoint: "https://example.test", token: "raw-secret" })
      )

      expect(redacted).toEqual({ endpoint: "https://example.test", token: "<redacted>" })
    }))

  it.effect("fails with BadConfig when config does not decode", () =>
    Effect.gen(function*() {
      const outcome = yield* sample.redact(Extension.ExtensionConfig.make({ endpoint: "" })).pipe(Effect.result)

      expect(Result.isFailure(outcome)).toBe(true)

      if (Result.isFailure(outcome)) {
        expect(outcome.failure.reason._tag).toBe("BadConfig")
      }
    }))
})

describe("Extension.storage", () => {
  it.effect("resolves the package storage directory under ELD_HOME", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fs.makeTempDirectoryScoped()
      const storage = yield* Extension.storage(Extension.Name.make("sample")).pipe(Effect.provide(withHome(root)))

      expect(storage).toBe(path.join(root, "packages", "sample"))
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})

describe("Extension.config", () => {
  it.effect("reads and decodes packages.<name>.config from eld.json, resolving secrets", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fs.makeTempDirectoryScoped()

      yield* fs.writeFileString(path.join(root, "secrets.json"), JSON.stringify({ "pkg-token": "secret-value" }))
      yield* fs.writeFileString(
        path.join(root, "eld.json"),
        JSON.stringify({
          packages: {
            other: { module: "/other/sensor.ts", config: { endpoint: "https://other.test", token: "other" } },
            sample: {
              module: "/my-pkg/src/sensor.ts",
              config: { endpoint: "https://right.test", token: { secret: "pkg-token" } }
            }
          }
        })
      )

      const found = yield* Extension.config(Extension.Name.make("sample"), SampleConfig).pipe(
        Effect.provide(withHome(root))
      )

      expect(Option.isSome(found)).toBe(true)

      if (Option.isSome(found)) {
        expect(found.value.endpoint).toBe("https://right.test")
        expect(Redacted.value(found.value.token)).toBe("secret-value")
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("returns none when eld.json is missing, the package entry has no config, or decoding fails", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fs.makeTempDirectoryScoped()

      expect(
        Option.isNone(
          yield* Extension.config(Extension.Name.make("sample"), SampleConfig).pipe(
            Effect.provide(withHome(root))
          )
        )
      ).toBe(true)

      yield* fs.writeFileString(
        path.join(root, "eld.json"),
        JSON.stringify({ packages: { sample: { module: "/my-pkg/src/sensor.ts" } } })
      )

      expect(
        Option.isNone(
          yield* Extension.config(Extension.Name.make("sample"), SampleConfig).pipe(
            Effect.provide(withHome(root))
          )
        )
      ).toBe(true)

      yield* fs.writeFileString(
        path.join(root, "eld.json"),
        JSON.stringify({ packages: { sample: { config: { endpoint: "" } } } })
      )

      expect(
        Option.isNone(
          yield* Extension.config(Extension.Name.make("sample"), SampleConfig).pipe(
            Effect.provide(withHome(root))
          )
        )
      ).toBe(true)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
