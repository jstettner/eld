import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { ConfigProvider, Effect, FileSystem, Layer, Option, Path, Redacted, Result, Schema } from "effect"
import * as Extension from "../src/Extension.ts"
import { Home } from "../src/Home.ts"
import { Directory } from "../src/Paths.ts"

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

describe("Extension.sensorStorage", () => {
  it.effect("resolves the sensor directory under ELD_HOME", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fs.makeTempDirectoryScoped()
      const storage = yield* Extension.sensorStorage(Extension.Name.make("sample")).pipe(Effect.provide(withHome(root)))

      expect(storage).toBe(path.join(root, "sensors", "sample"))
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})

describe("Extension.sensorConfig", () => {
  it.effect("reads and decodes the matching package's sensor config from eld.json, resolving secrets", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fs.makeTempDirectoryScoped()
      const pkg = Directory.make(path.join(root, "my-pkg"))

      yield* fs.writeFileString(path.join(root, "secrets.json"), JSON.stringify({ "sample-token": "secret-value" }))
      yield* fs.writeFileString(
        path.join(root, "eld.json"),
        JSON.stringify({
          sensors: [
            { module: "/other/sensor.ts", config: { endpoint: "https://wrong.test", token: "wrong" } },
            {
              module: path.join(pkg, "src", "sensor.ts"),
              config: { endpoint: "https://right.test", token: { secret: "sample-token" } }
            }
          ]
        })
      )

      const found = yield* Extension.sensorConfig(pkg, SampleConfig).pipe(Effect.provide(withHome(root)))

      expect(Option.isSome(found)).toBe(true)

      if (Option.isSome(found)) {
        expect(found.value.endpoint).toBe("https://right.test")
        expect(Redacted.value(found.value.token)).toBe("secret-value")
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("returns none when eld.json is missing or has no matching sensor", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fs.makeTempDirectoryScoped()
      const pkg = Directory.make(path.join(root, "my-pkg"))

      expect(Option.isNone(yield* Extension.sensorConfig(pkg, SampleConfig).pipe(Effect.provide(withHome(root))))).toBe(
        true
      )
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})

describe("Extension.packageConfig", () => {
  it.effect("reads and decodes packages.<name> from eld.json, resolving secrets", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fs.makeTempDirectoryScoped()

      yield* fs.writeFileString(path.join(root, "secrets.json"), JSON.stringify({ "pkg-token": "secret-value" }))
      yield* fs.writeFileString(
        path.join(root, "eld.json"),
        JSON.stringify({
          packages: {
            other: { endpoint: "https://other.test", token: "other" },
            sample: { endpoint: "https://right.test", token: { secret: "pkg-token" } }
          }
        })
      )

      const found = yield* Extension.packageConfig(Extension.Name.make("sample"), SampleConfig).pipe(
        Effect.provide(withHome(root))
      )

      expect(Option.isSome(found)).toBe(true)

      if (Option.isSome(found)) {
        expect(found.value.endpoint).toBe("https://right.test")
        expect(Redacted.value(found.value.token)).toBe("secret-value")
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("returns none when eld.json is missing, the package entry is absent, or decoding fails", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fs.makeTempDirectoryScoped()

      expect(
        Option.isNone(
          yield* Extension.packageConfig(Extension.Name.make("sample"), SampleConfig).pipe(
            Effect.provide(withHome(root))
          )
        )
      ).toBe(true)

      yield* fs.writeFileString(
        path.join(root, "eld.json"),
        JSON.stringify({ packages: { sample: { endpoint: "" } } })
      )

      expect(
        Option.isNone(
          yield* Extension.packageConfig(Extension.Name.make("sample"), SampleConfig).pipe(
            Effect.provide(withHome(root))
          )
        )
      ).toBe(true)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
