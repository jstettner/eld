import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { TestClock, TestConsole } from "effect/testing"
import * as Layers from "eld/Layers"

describe("Layers.live", () => {
  it.effect("formats log lines with the full ISO date alongside the time", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(Date.UTC(2026, 3, 12, 14, 22, 47, 570))
      yield* Effect.logInfo("eld started")

      const lines = yield* TestConsole.logLines
      const first = String(lines[0] ?? "")

      expect(lines).toHaveLength(1)
      expect(first).toContain("2026-04-12")
      expect(first).toContain("14:22:47.570")
      expect(first).toContain("eld started")
    }).pipe(Effect.provide(Layer.merge(Layers.live, TestConsole.layer))))
})
