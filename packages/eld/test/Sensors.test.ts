import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Schedule } from "effect"
import { FetchHttpClient } from "effect/http"
import { Extension, Settings } from "eld"
import { Home } from "eld/Home"
import * as Packages from "eld/Packages"
import { Pi } from "eld/Pi"
import * as SignalFiles from "eld/Signal/SignalFiles"
import { fileURLToPath } from "node:url"
import { account } from "./Backup/account.ts"
import { outcomes } from "./fixtures/RecordingSensor.ts"

const fixture = fileURLToPath(new URL("./fixtures/RecordingSensor.ts", import.meta.url))

const unusedPi = Pi.of({
  run: Effect.fn("Pi.run")(() => Effect.die("unused")),
  turn: Effect.fn("Pi.turn")(() => Effect.die("unused")),
  steer: Effect.fn("Pi.steer")(() => Effect.die("unused")),
  fresh: Effect.fn("Pi.fresh")(() => Effect.die("unused")),
  status: Effect.fn("Pi.status")(() => Effect.die("unused")),
  compact: Effect.fn("Pi.compact")(() => Effect.die("unused"))
})

const settingsWith = (kind: string): Settings.Settings => ({
  ...Settings.empty,
  packages: {
    [Extension.Name.make("recording")]: {
      module: Settings.ResourcePath.make(fixture),
      config: Settings.ExtensionConfig.make({ kind })
    }
  }
})

const ran = Effect.suspend(() => outcomes.length > 0 ? Effect.void : Effect.fail("not yet")).pipe(
  Effect.retry({ schedule: Schedule.spaced("5 millis"), times: 400 }),
  Effect.orDie
)

const started = (kind: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const home = yield* account()

    outcomes.length = 0

    yield* Effect.scoped(Effect.andThen(Packages.start(settingsWith(kind)), ran)).pipe(
      Effect.provideService(Home, home),
      Effect.provideService(Pi, unusedPi)
    )

    const signals = yield* SignalFiles.all().pipe(Effect.provideService(Home, home))
    const storage = path.join(home.root, "packages", "recording")

    return { signals, storage, stored: yield* fs.exists(storage) }
  }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, FetchHttpClient.layer]))

describe("Packages.start (sensors)", () => {
  it.live("runs a sensor with no session, in a folder of its own, and lets it emit its own kinds", () =>
    Effect.gen(function*() {
      const { signals, storage, stored } = yield* started("recording/seen")

      expect(signals.map((each) => each.kind)).toEqual(["recording/seen"])
      expect(stored).toBe(true)
      expect(outcomes).toEqual([`emitted recording/seen into ${storage}`, "cancel other/kind: ForeignKind"])
    }))

  it.live("refuses a signal named after another package", () =>
    Effect.gen(function*() {
      const { signals } = yield* started("google/mail")

      expect(signals).toEqual([])
      expect(outcomes[0]).toContain("ForeignKind")
    }))
})
