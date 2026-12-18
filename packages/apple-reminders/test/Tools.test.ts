import { DefaultResourceLoader } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Fiber, FileSystem, Latch, Layer, Option } from "effect"
import { TestClock } from "effect/testing"
import { Extension, Time } from "eld"
import * as Client from "../src/Client.ts"
import * as Config from "../src/Config.ts"
import * as Errors from "../src/Errors.ts"
import remindersExtension from "../src/extension.ts"
import * as OwnWrites from "../src/OwnWrites.ts"
import * as Tools from "../src/Tools.ts"
import * as Wire from "../src/Wire.ts"
import { makeHome } from "./helpers.ts"

const denied = Effect.fail(Errors.fail(new Errors.PermissionDenied({})))

const makeFakeClient = (overrides: Partial<Client.Client["Service"]>): Client.Client["Service"] => ({
  authorize: denied,
  lists: denied,
  list: () => denied,
  add: () => denied,
  update: () => denied,
  complete: () => denied,
  remove: () => denied,
  ...overrides
})

const settingsFor = (lists: ReadonlyArray<string>) =>
  Option.some(JSON.stringify({ packages: { "apple-reminders": { config: { lists } } } }))

const reasonTag = <E>(error: E): string => (error instanceof Errors.AppleRemindersError ? error.reason._tag : "")

const reminder = (
  id: string,
  list: Wire.ListName,
  title: string,
  completed = false
): Wire.Reminder => ({
  id: Wire.ReminderId.make(id),
  list,
  title: Wire.Title.make(title),
  priority: "none",
  completed: Wire.Completed.make(completed)
})

describe("apple-reminders extension", () => {
  it.live("registers all five reminders tools and disposes its runtime on session_shutdown", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()

      const names = yield* Effect.promise(async () => {
        const loader = new DefaultResourceLoader({
          cwd: directory,
          agentDir: directory,
          extensionFactories: [remindersExtension],
          noSkills: true,
          noPromptTemplates: true,
          noThemes: true,
          noContextFiles: true
        })

        await loader.reload()

        const ext = loader.getExtensions().extensions[0]!
        const registered = Array.from(ext.tools.keys()).toSorted()
        const shutdown = ext.handlers.get("session_shutdown") ?? []

        expect(shutdown).not.toHaveLength(0)

        for (const handler of shutdown) await handler()

        return registered
      })

      expect(names).toEqual([
        "reminders_add",
        "reminders_complete",
        "reminders_list",
        "reminders_remove",
        "reminders_update"
      ])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})

describe("Apple Reminders tools", () => {
  it.effect("reminders_list reads all configured lists, filters by list, forwards includeCompleted, and refuses unlisted lists", () =>
    Effect.gen(function*() {
      const { layer } = yield* makeHome(settingsFor(["Today", "Groceries"]))
      const seen: Array<Wire.ListQuery> = []

      const fake = makeFakeClient({
        list: (query) => {
          seen.push(query)

          return Effect.succeed({
            list: query.list,
            reminders: [
              reminder(
                query.list === "Today" ? "rem-1" : "rem-2",
                query.list,
                query.list === "Today" ? "Call bank" : "Eggs"
              )
            ]
          })
        }
      })

      const env = Layer.succeed(Client.Client, fake).pipe(Layer.provideMerge(layer))

      const all = JSON.parse(yield* Tools.list({}).pipe(Effect.provide(env)))

      expect(all.lists).toEqual(["Today", "Groceries"])
      expect(all.reminders.map((each: { readonly id: string }) => each.id)).toEqual(["rem-1", "rem-2"])
      expect(seen).toEqual([
        { list: "Today", includeCompleted: undefined },
        { list: "Groceries", includeCompleted: undefined }
      ])

      const filtered = JSON.parse(
        yield* Tools.list({ list: "Groceries", includeCompleted: true }).pipe(Effect.provide(env))
      )

      expect(filtered.lists).toEqual(["Groceries"])
      expect(seen[2]).toEqual({ list: "Groceries", includeCompleted: true })

      const refused = yield* Tools.list({ list: "Personal" }).pipe(Effect.provide(env), Effect.flip)

      expect(reasonTag(refused)).toBe("ListNotAllowed")
      expect(seen).toHaveLength(3)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("reminders_add defaults to the first list, honors allowlisted list, rejects unlisted list, and records own write", () =>
    Effect.gen(function*() {
      const at = Time.EpochMillis.make(1_760_000_000_000)

      yield* TestClock.setTime(at)

      const { layer } = yield* makeHome(settingsFor(["Today", "Groceries"]))
      const seen: Array<Wire.NewReminder> = []

      const fake = makeFakeClient({
        add: (input) => {
          seen.push(input)

          return Effect.succeed({
            id: Wire.ReminderId.make(`rem-${seen.length}`),
            list: input.list,
            title: input.title,
            notes: input.notes ?? null,
            url: input.url ?? null,
            due: input.due ?? null,
            priority: input.priority ?? "none",
            completed: Wire.Completed.make(false)
          })
        }
      })

      const env = Layer.succeed(Client.Client, fake).pipe(Layer.provideMerge(layer))

      const createdDefault = JSON.parse(yield* Tools.add({ title: "Renew license" }).pipe(Effect.provide(env)))

      expect(createdDefault).toMatchObject({ id: "rem-1", list: "Today", title: "Renew license" })
      expect(seen[0]).toEqual({ list: "Today", title: "Renew license" })

      const createdExplicit = JSON.parse(
        yield* Tools.add({
          title: "Buy milk",
          list: "Groceries",
          notes: "Whole milk",
          url: "https://example.com/list",
          due: "2026-12-20",
          priority: "high"
        }).pipe(Effect.provide(env))
      )

      expect(createdExplicit).toMatchObject({ id: "rem-2", list: "Groceries", priority: "high" })
      expect(seen[1]).toEqual({
        list: "Groceries",
        title: "Buy milk",
        notes: "Whole milk",
        url: "https://example.com/list",
        due: "2026-12-20",
        priority: "high"
      })

      const refused = yield* Tools.add({ title: "Nope", list: "Personal" }).pipe(Effect.provide(env), Effect.flip)

      expect(reasonTag(refused)).toBe("ListNotAllowed")
      expect(seen).toHaveLength(2)

      const storage = yield* Extension.storage(Config.NAME).pipe(Effect.provide(layer))
      const markers = yield* OwnWrites.all(storage)

      expect(markers).toHaveLength(2)
      expect(markers).toEqual(
        expect.arrayContaining([
          { id: "rem-1", action: "added", at },
          { id: "rem-2", action: "added", at }
        ])
      )
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("reminders_update preserves omitted fields, forwards null to clear fields, records own write, and enforces allowlist", () =>
    Effect.gen(function*() {
      const at = Time.EpochMillis.make(1_760_000_002_000)

      yield* TestClock.setTime(at)

      const { layer } = yield* makeHome(settingsFor(["Today", "Groceries"]))
      const seen: Array<Wire.ReminderPatch> = []

      const fake = makeFakeClient({
        update: (patch) => {
          seen.push(patch)

          return Effect.succeed({
            id: patch.id,
            list: patch.list,
            title: patch.title ?? Wire.Title.make("Existing"),
            notes: patch.notes ?? null,
            url: patch.url ?? null,
            due: patch.due ?? null,
            priority: patch.priority ?? "none",
            completed: Wire.Completed.make(false)
          })
        }
      })

      const env = Layer.succeed(Client.Client, fake).pipe(Layer.provideMerge(layer))

      const cleared = JSON.parse(
        yield* Tools.update({
          id: "rem-1",
          notes: null,
          url: null,
          due: null
        }).pipe(Effect.provide(env))
      )

      expect(cleared).toMatchObject({ id: "rem-1", list: "Today", notes: null, url: null, due: null })
      expect(seen[0]).toEqual({ list: "Today", id: "rem-1", notes: null, url: null, due: null })
      expect("title" in seen[0]!).toBe(false)
      expect("priority" in seen[0]!).toBe(false)

      const renamed = JSON.parse(
        yield* Tools.update({
          id: "rem-2",
          list: "Groceries",
          title: "Buy oat milk",
          priority: "medium"
        }).pipe(Effect.provide(env))
      )

      expect(renamed).toMatchObject({ id: "rem-2", list: "Groceries", title: "Buy oat milk", priority: "medium" })
      expect(seen[1]).toEqual({ list: "Groceries", id: "rem-2", title: "Buy oat milk", priority: "medium" })
      expect("notes" in seen[1]!).toBe(false)
      expect("url" in seen[1]!).toBe(false)
      expect("due" in seen[1]!).toBe(false)

      const refused = yield* Tools.update({ id: "rem-1", list: "Personal", title: "No" }).pipe(
        Effect.provide(env),
        Effect.flip
      )

      expect(reasonTag(refused)).toBe("ListNotAllowed")
      expect(seen).toHaveLength(2)

      const storage = yield* Extension.storage(Config.NAME).pipe(Effect.provide(layer))

      expect(yield* OwnWrites.all(storage)).toEqual([
        { id: "rem-1", action: "updated", at },
        { id: "rem-2", action: "updated", at }
      ])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect(
    "reminders_complete defaults completed to true and records completed or updated own write",
    () =>
      Effect.gen(function*() {
        const at = Time.EpochMillis.make(1_760_000_005_000)

        yield* TestClock.setTime(at)

        const { layer } = yield* makeHome(settingsFor(["Today", "Groceries"]))
        const seen: Array<Wire.CompletionChange> = []

        const fake = makeFakeClient({
          complete: (change) => {
            seen.push(change)

            return Effect.succeed(reminder(change.id, change.list, "Call bank", change.completed))
          }
        })

        const env = Layer.succeed(Client.Client, fake).pipe(Layer.provideMerge(layer))
        const storage = yield* Extension.storage(Config.NAME).pipe(Effect.provide(layer))

        const done = JSON.parse(yield* Tools.complete({ id: "rem-1" }).pipe(Effect.provide(env)))

        expect(done).toMatchObject({ id: "rem-1", list: "Today", completed: true })
        expect(seen[0]).toEqual({ list: "Today", id: "rem-1", completed: true })
        expect(yield* OwnWrites.all(storage)).toEqual([{ id: "rem-1", action: "completed", at }])

        const reopened = JSON.parse(
          yield* Tools.complete({ id: "rem-1", list: "Groceries", completed: false }).pipe(Effect.provide(env))
        )

        expect(reopened).toMatchObject({ id: "rem-1", list: "Groceries", completed: false })
        expect(seen[1]).toEqual({ list: "Groceries", id: "rem-1", completed: false })
        expect(yield* OwnWrites.all(storage)).toEqual([
          { id: "rem-1", action: "completed", at },
          { id: "rem-1", action: "updated", at }
        ])

        const refused = yield* Tools.complete({ id: "rem-1", list: "Personal" }).pipe(Effect.provide(env), Effect.flip)

        expect(reasonTag(refused)).toBe("ListNotAllowed")
        expect(seen).toHaveLength(2)
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.effect("reminders_complete pre-records own write while in flight and records updated id if changed", () =>
    Effect.gen(function*() {
      const at = Time.EpochMillis.make(1_760_000_007_000)

      yield* TestClock.setTime(at)

      const { layer } = yield* makeHome(settingsFor(["Today"]))
      const storage = yield* Extension.storage(Config.NAME).pipe(Effect.provide(layer))

      const inFlight = yield* Latch.make(false)
      const release = yield* Latch.make(false)

      const env = Layer.succeed(
        Client.Client,
        makeFakeClient({
          complete: (change) =>
            Effect.gen(function*() {
              yield* inFlight.open
              yield* release.await

              return reminder("rem-canonical", change.list, "Call bank", change.completed)
            })
        })
      ).pipe(Layer.provideMerge(layer))

      const fiber = yield* Tools.complete({ id: "rem-1" }).pipe(Effect.provide(env), Effect.forkChild)

      yield* inFlight.await
      expect(yield* OwnWrites.all(storage)).toEqual([{ id: "rem-1", action: "completed", at }])

      yield* release.open
      expect(JSON.parse(yield* Fiber.join(fiber))).toMatchObject({ id: "rem-canonical", completed: true })
      expect(yield* OwnWrites.all(storage)).toEqual([
        { id: "rem-1", action: "completed", at },
        { id: "rem-canonical", action: "completed", at }
      ])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("reminders_remove deletes the reminder, enforces allowlist, and leaves existing own writes intact", () =>
    Effect.gen(function*() {
      const at = Time.EpochMillis.make(1_760_000_010_000)
      const { layer } = yield* makeHome(settingsFor(["Today", "Groceries"]))
      const storage = yield* Extension.storage(Config.NAME).pipe(Effect.provide(layer))
      const targetId = Wire.ReminderId.make("rem-1")

      yield* OwnWrites.record(storage, targetId, "added", at)
      yield* OwnWrites.record(storage, targetId, "completed", at)

      const seen: Array<Wire.ReminderTarget> = []

      const fake = makeFakeClient({
        remove: (target) => {
          seen.push(target)

          return Effect.succeed({ id: target.id })
        }
      })

      const env = Layer.succeed(Client.Client, fake).pipe(Layer.provideMerge(layer))

      const removed = JSON.parse(yield* Tools.remove({ id: "rem-1", list: "Groceries" }).pipe(Effect.provide(env)))

      expect(removed).toEqual({ id: "rem-1" })
      expect(seen).toEqual([{ list: "Groceries", id: "rem-1" }])
      expect(yield* OwnWrites.all(storage)).toEqual(
        expect.arrayContaining([
          { id: "rem-1", action: "added", at },
          { id: "rem-1", action: "completed", at }
        ])
      )

      const refused = yield* Tools.remove({ id: "rem-2", list: "Personal" }).pipe(Effect.provide(env), Effect.flip)

      expect(reasonTag(refused)).toBe("ListNotAllowed")
      expect(seen).toHaveLength(1)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("rejects invalid tool inputs with InvalidInput before touching the client", () =>
    Effect.gen(function*() {
      const { layer } = yield* makeHome(settingsFor(["Today"]))
      let calls = 0

      const touch = () => {
        calls += 1

        return denied
      }

      const fake = makeFakeClient({
        list: touch,
        add: touch,
        update: touch,
        complete: touch,
        remove: touch
      })

      const env = Layer.succeed(Client.Client, fake).pipe(Layer.provideMerge(layer))

      const failures = yield* Effect.forEach(
        [
          Tools.list({ list: "" }),
          Tools.list({ includeCompleted: "yes" }),
          Tools.add({ title: "" }),
          Tools.add({ title: "Task", due: "not-a-date" }),
          Tools.add({ title: "Task", due: "2026-12-01T09:00:00" }),
          Tools.add({ title: "Task", priority: "urgent" }),
          Tools.update({ id: "" }),
          Tools.update({ id: "rem-1", due: "bad" }),
          Tools.complete({ id: "" }),
          Tools.complete({ id: "rem-1", completed: "true" }),
          Tools.remove({ id: "" })
        ],
        (effect) => effect.pipe(Effect.provide(env), Effect.flip)
      )

      expect(failures.map(reasonTag)).toEqual(failures.map(() => "InvalidInput"))
      expect(calls).toBe(0)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
