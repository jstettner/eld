import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Clock, Effect, Fiber, FileSystem, Latch, Layer, Path, Ref, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Time } from "eld"
import type * as Extension from "eld/Extension"
import { Directory } from "eld/Paths"
import { ExitCode } from "eld/Process"
import * as Kind from "eld/Signal/Kind"
import * as Signal from "eld/Signal/Signal"
import * as Client from "../src/Client.ts"
import type * as Config from "../src/Config.ts"
import * as Errors from "../src/Errors.ts"
import * as OwnWrites from "../src/OwnWrites.ts"
import * as State from "../src/State.ts"
import * as Watch from "../src/Watch.ts"
import * as Wire from "../src/Wire.ts"

const TODAY = Wire.ListName.make("Today")

const WORK = Wire.ListName.make("Work")

const reminder = (
  id: string,
  completed: boolean,
  list: Wire.ListName = TODAY,
  title = `Private ${id}`
): Wire.Reminder => ({
  id: Wire.ReminderId.make(id),
  list,
  title: Wire.Title.make(title),
  notes: Wire.Notes.make(`Secret note ${id}`),
  priority: "none",
  completed: Wire.Completed.make(completed)
})

const unused = Effect.die("unused in Watch.test")

const unusedMethod = Effect.fnUntraced(function*() {
  return yield* unused
})

const fakeClient = (list: (query: Wire.ListQuery) => Effect.Effect<Wire.Listing, Errors.AppleRemindersError>) =>
  Layer.succeed(
    Client.Client,
    Client.Client.of({
      authorize: unused,
      lists: unused,
      list,
      add: unusedMethod,
      update: unusedMethod,
      complete: unusedMethod,
      remove: unusedMethod
    })
  )

const makeSensing = Effect.fn("makeSensing")(function*(storage: Directory) {
  const emitted = yield* Ref.make<ReadonlyArray<Signal.Draft>>([])
  const cancelled = yield* Ref.make<ReadonlyArray<{ readonly kind: Kind.Kind; readonly key: Signal.Key }>>([])

  const sensing: Extension.Sensing = {
    storage,
    emit: (draft) =>
      Ref.update(emitted, (all) => [...all, draft]).pipe(
        Effect.as({ ...draft, id: Signal.Id.make(`${draft.at}-a`) })
      ),
    cancel: (kind, key) => Ref.update(cancelled, (all) => [...all, { kind, key }])
  }

  return { sensing, emitted, cancelled }
})

const readState = Effect.fn("readState")(function*(storage: Directory) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const text = yield* fs.readFileString(path.join(storage, "watch.json"))

  return yield* Schema.decodeEffect(Schema.fromJsonString(State.State))(text)
})

const clockOnSleep = Effect.fn("clockOnSleep")(function*(onSleep: () => Effect.Effect<void>) {
  const real = yield* Clock.Clock

  return Clock.Clock.of({
    currentTimeMillisUnsafe: () => real.currentTimeMillisUnsafe(),
    currentTimeMillis: real.currentTimeMillis,
    currentTimeNanosUnsafe: () => real.currentTimeNanosUnsafe(),
    currentTimeNanos: real.currentTimeNanos,
    monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
    monotonicTimeNanos: real.monotonicTimeNanos,
    sleep: Effect.fnUntraced(function*(duration) {
      yield* onSleep()

      return yield* real.sleep(duration)
    })
  })
})

const runOneTick = Effect.fn("runOneTick")(function*(
  config: Config.Config,
  sensing: Extension.Sensing,
  client: Layer.Layer<Client.Client>
) {
  const done = yield* Latch.make(false)
  const observedClock = yield* clockOnSleep(() => done.open)

  const fiber = yield* Watch.run(config, sensing).pipe(
    Effect.provide(client),
    Effect.provideService(Clock.Clock, observedClock),
    Effect.forkScoped
  )

  yield* done.await
  yield* Fiber.interrupt(fiber)
})

describe("Watch", () => {
  it.effect("baselines on first tick and detects external additions and completions after pollEvery", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const storage = Directory.make(yield* fs.makeTempDirectoryScoped({ prefix: "eld-reminders-watch-" }))
      const { sensing, emitted } = yield* makeSensing(storage)
      const start = Time.EpochMillis.make(Date.UTC(2026, 11, 17, 12, 0, 0))

      yield* TestClock.setTime(start)

      const current = yield* Ref.make<ReadonlyArray<Wire.Reminder>>([
        reminder("r1", false),
        reminder("r2", false)
      ])

      const tick1Done = yield* Latch.make(false)
      const tick2Done = yield* Latch.make(false)
      const ticks = yield* Ref.make(0)

      const observedClock = yield* clockOnSleep(() =>
        Ref.updateAndGet(ticks, (count) => count + 1).pipe(
          Effect.flatMap((count) => {
            if (count === 1) return tick1Done.open

            if (count === 2) return tick2Done.open

            return Effect.void
          })
        )
      )

      const client = fakeClient((query) =>
        Ref.get(current).pipe(Effect.map((reminders) => ({ list: query.list, reminders })))
      )

      const config: Config.Config = {
        lists: [TODAY],
        pollEvery: Time.Minutes.make(2),
        debounce: Time.Minutes.make(3)
      }

      const fiber = yield* Watch.run(config, sensing).pipe(
        Effect.provide(client),
        Effect.provideService(Clock.Clock, observedClock),
        Effect.forkScoped
      )

      yield* tick1Done.await
      expect(yield* Ref.get(emitted)).toEqual([])
      const firstState = yield* readState(storage)

      expect(firstState.lists[TODAY]?.polledAt).toBe(start)
      expect(Object.keys(firstState.lists[TODAY]?.items ?? {})).toEqual(["r1", "r2"])

      yield* Ref.set(current, [
        reminder("r1", true),
        reminder("r2", false, TODAY, "Edited scope"),
        reminder("r3", false)
      ])
      yield* TestClock.adjust("2 minutes")
      yield* tick2Done.await
      yield* Fiber.interrupt(fiber)

      const secondTickAt = Time.EpochMillis.make(start + 120_000)
      const debouncedAt = Time.EpochMillis.make(secondTickAt + 180_000)

      expect(yield* Ref.get(emitted)).toEqual([
        {
          kind: Kind.Kind.make("apple-reminders/completed"),
          key: Signal.Key.make("completed:r1"),
          subject: Signal.Subject.make("apple-reminders:r1"),
          at: secondTickAt,
          data: { id: Wire.ReminderId.make("r1"), list: TODAY }
        },
        {
          kind: Kind.Kind.make("apple-reminders/updated"),
          key: Signal.Key.make("updated:r2"),
          subject: Signal.Subject.make("apple-reminders:r2"),
          at: debouncedAt,
          data: { id: Wire.ReminderId.make("r2"), list: TODAY }
        },
        {
          kind: Kind.Kind.make("apple-reminders/added"),
          key: Signal.Key.make("added:r3"),
          subject: Signal.Subject.make("apple-reminders:r3"),
          at: debouncedAt,
          data: { id: Wire.ReminderId.make("r3"), list: TODAY }
        }
      ])

      const secondState = yield* readState(storage)

      expect(secondState.lists[TODAY]?.polledAt).toBe(secondTickAt)
      expect(secondState.lists[TODAY]?.items[Wire.ReminderId.make("r1")]?.completed).toBe(true)
      expect(secondState.lists[TODAY]?.items[Wire.ReminderId.make("r2")]?.pending).toEqual({
        action: "updated",
        until: debouncedAt
      })
      expect(secondState.lists[TODAY]?.items[Wire.ReminderId.make("r3")]?.pending).toEqual({
        action: "added",
        until: debouncedAt
      })
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("cancels a pending debounced signal through sensing.cancel when the item is completed before settle", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const storage = Directory.make(yield* fs.makeTempDirectoryScoped({ prefix: "eld-reminders-cancel-" }))
      const { sensing, emitted, cancelled } = yield* makeSensing(storage)
      const start = Time.EpochMillis.make(Date.UTC(2026, 11, 17, 12, 30, 0))

      yield* TestClock.setTime(start)

      const config: Config.Config = {
        lists: [TODAY],
        pollEvery: Time.Minutes.make(2),
        debounce: Time.Minutes.make(3)
      }

      yield* runOneTick(
        config,
        sensing,
        fakeClient((query) => Effect.succeed({ list: query.list, reminders: [reminder("r1", false)] }))
      )

      yield* TestClock.adjust("1 minute")
      yield* runOneTick(
        config,
        sensing,
        fakeClient((query) =>
          Effect.succeed({ list: query.list, reminders: [reminder("r1", false, TODAY, "Scope changed")] })
        )
      )

      yield* TestClock.adjust("1 minute")
      yield* runOneTick(
        config,
        sensing,
        fakeClient((query) =>
          Effect.succeed({ list: query.list, reminders: [reminder("r1", true, TODAY, "Scope changed")] })
        )
      )

      expect(yield* Ref.get(cancelled)).toEqual([
        { kind: Kind.Kind.make("apple-reminders/updated"), key: Signal.Key.make("updated:r1") }
      ])
      expect((yield* Ref.get(emitted)).map((signal) => signal.kind)).toEqual([
        Kind.Kind.make("apple-reminders/updated"),
        Kind.Kind.make("apple-reminders/completed")
      ])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("reads own writes after client.list so an in-flight tool add suppresses a false signal", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const storage = Directory.make(yield* fs.makeTempDirectoryScoped({ prefix: "eld-reminders-race-" }))
      const { sensing, emitted } = yield* makeSensing(storage)
      const start = Time.EpochMillis.make(Date.UTC(2026, 11, 17, 13, 0, 0))

      yield* TestClock.setTime(start)

      const config: Config.Config = {
        lists: [TODAY],
        pollEvery: Time.Minutes.make(2),
        debounce: Time.Minutes.make(3)
      }

      const baselineClient = fakeClient((query) =>
        Effect.succeed({ list: query.list, reminders: [reminder("r1", false)] })
      )

      yield* runOneTick(config, sensing, baselineClient)
      expect(yield* Ref.get(emitted)).toEqual([])

      const inList = yield* Latch.make(false)
      const releaseList = yield* Latch.make(false)
      const done = yield* Latch.make(false)
      const observedClock = yield* clockOnSleep(() => done.open)

      const racingClient = fakeClient((query) =>
        Effect.gen(function*() {
          yield* inList.open
          yield* releaseList.await

          return { list: query.list, reminders: [reminder("r1", false), reminder("r2", false)] }
        })
      )

      const fiber = yield* Watch.run(config, sensing).pipe(
        Effect.provide(racingClient),
        Effect.provideService(Clock.Clock, observedClock),
        Effect.forkScoped
      )

      yield* inList.await
      yield* OwnWrites.record(storage, Wire.ReminderId.make("r2"), "added", start)
      yield* releaseList.open
      yield* done.await
      yield* Fiber.interrupt(fiber)

      expect(yield* Ref.get(emitted)).toEqual([])
      const finalState = yield* readState(storage)

      expect(finalState.lists[TODAY]?.polledAt).toBe(start)
      expect(Object.keys(finalState.lists[TODAY]?.items ?? {})).toEqual(["r1", "r2"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("baselines a newly configured list without affecting signals for existing lists", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const storage = Directory.make(yield* fs.makeTempDirectoryScoped({ prefix: "eld-reminders-lists-" }))
      const { sensing, emitted } = yield* makeSensing(storage)
      const start = Time.EpochMillis.make(Date.UTC(2026, 11, 17, 14, 0, 0))

      yield* TestClock.setTime(start)

      const firstClient = fakeClient((query) =>
        Effect.succeed({ list: query.list, reminders: [reminder("r1", false, query.list)] })
      )

      yield* runOneTick(
        { lists: [TODAY], pollEvery: Time.Minutes.make(2), debounce: Time.Minutes.make(3) },
        sensing,
        firstClient
      )

      const expandedClient = fakeClient((query) =>
        Effect.succeed({
          list: query.list,
          reminders: query.list === TODAY
            ? [reminder("r1", false, TODAY), reminder("r2", false, TODAY)]
            : [reminder("w1", false, WORK)]
        })
      )

      yield* runOneTick(
        { lists: [TODAY, WORK], pollEvery: Time.Minutes.make(2), debounce: Time.Minutes.make(3) },
        sensing,
        expandedClient
      )

      expect(yield* Ref.get(emitted)).toEqual([
        {
          kind: Kind.Kind.make("apple-reminders/added"),
          key: Signal.Key.make("added:r2"),
          subject: Signal.Subject.make("apple-reminders:r2"),
          at: Time.EpochMillis.make(start + 180_000),
          data: { id: Wire.ReminderId.make("r2"), list: TODAY }
        }
      ])

      const expandedState = yield* readState(storage)

      expect(Object.keys(expandedState.lists[TODAY]?.items ?? {})).toEqual(["r1", "r2"])
      expect(Object.keys(expandedState.lists[WORK]?.items ?? {})).toEqual(["w1"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("logs transient client failures and keeps polling on subsequent ticks", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const storage = Directory.make(yield* fs.makeTempDirectoryScoped({ prefix: "eld-reminders-retry-" }))
      const { sensing, emitted } = yield* makeSensing(storage)
      const start = Time.EpochMillis.make(Date.UTC(2026, 11, 17, 15, 0, 0))

      yield* TestClock.setTime(start)

      const attempt = yield* Ref.make(0)
      const ticks = yield* Ref.make(0)
      const tick1 = yield* Latch.make(false)
      const tick2 = yield* Latch.make(false)
      const tick3 = yield* Latch.make(false)

      const observedClock = yield* clockOnSleep(() =>
        Ref.updateAndGet(ticks, (count) => count + 1).pipe(
          Effect.flatMap((count) => {
            if (count === 1) return tick1.open

            if (count === 2) return tick2.open

            if (count === 3) return tick3.open

            return Effect.void
          })
        )
      )

      const flakyClient = fakeClient((query) =>
        Ref.updateAndGet(attempt, (count) => count + 1).pipe(
          Effect.flatMap((count) => {
            if (count === 1) return Effect.succeed({ list: query.list, reminders: [reminder("r1", false)] })

            if (count === 2) {
              return Effect.fail(Errors.fail(new Errors.HelperFailed({ step: "run", exitCode: ExitCode.make(5) })))
            }

            return Effect.succeed({ list: query.list, reminders: [reminder("r1", true)] })
          })
        )
      )

      const config: Config.Config = {
        lists: [TODAY],
        pollEvery: Time.Minutes.make(2),
        debounce: Time.Minutes.make(3)
      }

      const fiber = yield* Watch.run(config, sensing).pipe(
        Effect.provide(flakyClient),
        Effect.provideService(Clock.Clock, observedClock),
        Effect.forkScoped
      )

      yield* tick1.await
      yield* TestClock.adjust("2 minutes")
      yield* tick2.await
      expect(yield* Ref.get(emitted)).toEqual([])

      yield* TestClock.adjust("2 minutes")
      yield* tick3.await
      yield* Fiber.interrupt(fiber)

      expect(yield* Ref.get(emitted)).toEqual([
        {
          kind: Kind.Kind.make("apple-reminders/completed"),
          key: Signal.Key.make("completed:r1"),
          subject: Signal.Subject.make("apple-reminders:r1"),
          at: Time.EpochMillis.make(start + 240_000),
          data: { id: Wire.ReminderId.make("r1"), list: TODAY }
        }
      ])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
