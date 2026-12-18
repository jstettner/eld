import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Fiber, FileSystem, Latch, Schema } from "effect"
import { TestClock } from "effect/testing"
import * as OwnWrites from "../src/OwnWrites.ts"
import { Directory } from "../src/Paths.ts"
import * as Time from "../src/Time.ts"

const ItemId = Schema.NonEmptyString.pipe(Schema.brand("TestOwnWriteId"))

const Action = Schema.Literals(["added", "updated"])

const writes = OwnWrites.make({ id: ItemId, action: Action })

describe("OwnWrites", () => {
  it.effect("returns empty when no log exists and appends decoded entries", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const storage = Directory.make(yield* fs.makeTempDirectoryScoped())
      const at = Time.EpochMillis.make(1_760_000_000_000)

      expect(yield* writes.all(storage)).toEqual([])

      yield* writes.record(storage, ItemId.make("item-1"), "added", at)

      expect(yield* writes.all(storage)).toEqual([{ id: "item-1", action: "added", at }])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("recordAround pre-records before the write finishes and records canonical id if it changes", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const storage = Directory.make(yield* fs.makeTempDirectoryScoped())
      const at = Time.EpochMillis.make(1_760_000_005_000)

      yield* TestClock.setTime(at)

      const inFlight = yield* Latch.make(false)
      const release = yield* Latch.make(false)

      const fiber = yield* writes
        .recordAround(
          storage,
          ItemId.make("temp-id"),
          "updated",
          Effect.gen(function*() {
            yield* inFlight.open
            yield* release.await

            return { id: ItemId.make("canonical-id") }
          }),
          (result) => result.id
        )
        .pipe(Effect.forkChild)

      yield* inFlight.await
      expect(yield* writes.all(storage)).toEqual([{ id: "temp-id", action: "updated", at }])

      yield* release.open
      expect(yield* Fiber.join(fiber)).toEqual({ id: "canonical-id" })
      expect(yield* writes.all(storage)).toEqual([
        { id: "temp-id", action: "updated", at },
        { id: "canonical-id", action: "updated", at }
      ])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
