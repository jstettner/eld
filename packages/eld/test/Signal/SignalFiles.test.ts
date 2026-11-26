import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Time } from "eld"
import { Home } from "eld/Home"
import * as Kind from "eld/Signal/Kind"
import * as Signal from "eld/Signal/Signal"
import * as SignalFiles from "eld/Signal/SignalFiles"
import { account } from "../Backup/account.ts"

const remind = Kind.Kind.make("tasks/remind")

const at = (minutes: number) => Time.EpochMillis.make(minutes * 60_000)

const inAccount = <A, E>(effect: Effect.Effect<A, E, Home | NodeServices.NodeServices>) =>
  Effect.gen(function*() {
    const home = yield* account()

    return yield* effect.pipe(Effect.provideService(Home, home))
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

const ids = (signals: ReadonlyArray<Signal.Signal>) => signals.map((each) => each.id).toSorted()

describe("SignalFiles", () => {
  it.effect("reads back what was emitted", () =>
    inAccount(Effect.gen(function*() {
      const emitted = yield* SignalFiles.emit({ kind: remind, at: at(1), data: { path: "tasks/a.md" } })

      expect(yield* SignalFiles.all()).toEqual([emitted])
    })))

  it.effect("replaces a waiting signal of the same kind and key, so a moved timer moves", () =>
    inAccount(Effect.gen(function*() {
      const key = Signal.Key.make("tasks/a.md")

      yield* SignalFiles.emit({ kind: remind, key, at: at(10) })
      const moved = yield* SignalFiles.emit({ kind: remind, key, at: at(20) })
      const other = yield* SignalFiles.emit({ kind: remind, key: Signal.Key.make("tasks/b.md"), at: at(10) })

      expect(ids(yield* SignalFiles.all())).toEqual(ids([moved, other]))
    })))

  it.effect("cancels a timer by its key", () =>
    inAccount(Effect.gen(function*() {
      const key = Signal.Key.make("tasks/a.md")

      yield* SignalFiles.emit({ kind: remind, key, at: at(10) })
      yield* SignalFiles.cancel(remind, key)

      expect(yield* SignalFiles.all()).toEqual([])
    })))

  it.effect("keeps every signal emitted at once", () =>
    inAccount(Effect.gen(function*() {
      const emitted = yield* Effect.forEach(
        Array.from({ length: 20 }, (_, index) => index),
        (index) => SignalFiles.emit({ kind: remind, at: at(index) }),
        { concurrency: "unbounded" }
      )

      expect(ids(yield* SignalFiles.all())).toEqual(ids(emitted))
    })))

  it.effect("doesn't remove a timer that was moved after it was read", () =>
    inAccount(Effect.gen(function*() {
      const key = Signal.Key.make("tasks/a.md")
      const read = yield* SignalFiles.emit({ kind: remind, key, at: at(10) })
      const moved = yield* SignalFiles.emit({ kind: remind, key, at: at(20) })

      yield* SignalFiles.remove([read])

      expect(yield* SignalFiles.all()).toEqual([moved])
    })))
})
