import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Console, Effect, FileSystem, Layer, Option, Path } from "effect"
import { Command } from "effect/cli"
import type { Home } from "eld/Home"
import { appleReminders } from "../src/Cli.ts"
import * as Client from "../src/Client.ts"
import * as Errors from "../src/Errors.ts"
import * as Wire from "../src/Wire.ts"
import { directReminders, makeFakeBuildSpawner, makeHome } from "./helpers.ts"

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

const runCli = (args: ReadonlyArray<string>, client: Client.Client["Service"], homeLayer: Layer.Layer<Home>) =>
  Effect.gen(function*() {
    const lines: Array<string> = []

    const capture = Layer.succeed(Console.Console, {
      ...console,
      log: (...parts: ReadonlyArray<string>) => lines.push(parts.join(" "))
    })

    const env = Layer.mergeAll(
      directReminders(client),
      Layer.succeed(Client.Authorizer, Client.Authorizer.of({ authorize: client.authorize }))
    ).pipe(
      Layer.provideMerge(homeLayer),
      Layer.provideMerge(capture)
    )

    yield* Command.runWith(appleReminders, { version: "0.0.0", renderErrors: false })(args).pipe(Effect.provide(env))

    return lines.join("\n")
  })

const reasonTag = <E extends { readonly _tag: string }>(error: E): string =>
  error instanceof Errors.AppleRemindersError ? error.reason._tag : ""

const settingsFor = (config: { readonly lists: ReadonlyArray<string>; readonly helper?: string }) =>
  Option.some(JSON.stringify({ packages: { "apple-reminders": { config } } }))

describe("Cli", () => {
  it.live("prints authorize and lists JSON", () =>
    Effect.gen(function*() {
      const { layer } = yield* makeHome()

      const fake = makeFakeClient({
        authorize: Effect.succeed({ status: "fullAccess", granted: Wire.Granted.make(true) }),
        lists: Effect.succeed({ lists: [Wire.ListName.make("Today"), Wire.ListName.make("Shopping")] })
      })

      expect(JSON.parse(yield* runCli(["authorize"], fake, layer))).toEqual({ status: "fullAccess", granted: true })
      expect(JSON.parse(yield* runCli(["lists"], fake, layer))).toEqual({ lists: ["Today", "Shopping"] })
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("lists configured lists, filters by --list, forwards --all, and rejects unlisted names", () =>
    Effect.gen(function*() {
      const { layer } = yield* makeHome(settingsFor({ lists: ["Eld", "Groceries"] }))
      const seen: Array<Wire.ListQuery> = []

      const fake = makeFakeClient({
        list: (query) => {
          seen.push(query)

          return Effect.succeed({
            list: query.list,
            reminders: [
              {
                id: Wire.ReminderId.make(query.list === "Eld" ? "rem-1" : "rem-2"),
                list: query.list,
                title: Wire.Title.make(query.list === "Eld" ? "Renew passport" : "Buy milk"),
                priority: "none",
                completed: Wire.Completed.make(false)
              }
            ]
          })
        }
      })

      const combined = JSON.parse(yield* runCli(["list"], fake, layer))

      expect(combined.lists).toEqual(["Eld", "Groceries"])
      expect(combined.reminders.map((each: { readonly id: string }) => each.id)).toEqual(["rem-1", "rem-2"])
      expect(seen[0]?.includeCompleted).toBeUndefined()

      const filtered = JSON.parse(yield* runCli(["list", "--list", "Groceries", "--all"], fake, layer))

      expect(filtered.lists).toEqual(["Groceries"])
      expect(seen[2]).toEqual({ list: "Groceries", includeCompleted: true })

      const refused = yield* runCli(["list", "--list", "Personal"], fake, layer).pipe(Effect.flip)

      expect(reasonTag(refused)).toBe("ListNotAllowed")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("verifies every configured list and propagates NotConfigured and PermissionDenied", () =>
    Effect.gen(function*() {
      const configured = yield* makeHome(settingsFor({ lists: ["Eld", "Groceries"] }))

      const fake = makeFakeClient({
        list: (query) =>
          Effect.succeed({
            list: query.list,
            reminders: query.list === "Eld"
              ? [
                {
                  id: Wire.ReminderId.make("rem-1"),
                  list: query.list,
                  title: Wire.Title.make("Open"),
                  priority: "none",
                  completed: Wire.Completed.make(false)
                },
                {
                  id: Wire.ReminderId.make("rem-2"),
                  list: query.list,
                  title: Wire.Title.make("Closed"),
                  priority: "none",
                  completed: Wire.Completed.make(true)
                }
              ]
              : []
          })
      })

      expect(JSON.parse(yield* runCli(["verify"], fake, configured.layer))).toEqual({
        ok: true,
        lists: [
          { list: "Eld", openCount: 1 },
          { list: "Groceries", openCount: 0 }
        ]
      })

      const unconfigured = yield* makeHome(Option.some(JSON.stringify({})))

      expect(reasonTag(yield* runCli(["verify"], makeFakeClient({}), unconfigured.layer).pipe(Effect.flip))).toBe(
        "NotConfigured"
      )
      expect(reasonTag(yield* runCli(["verify"], makeFakeClient({}), configured.layer).pipe(Effect.flip))).toBe(
        "PermissionDenied"
      )
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("builds the helper to default path when unconfigured and to config.helper when configured", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const fake = makeFakeClient({})
      const buildSpawner = makeFakeBuildSpawner(fs)

      const unconfigured = yield* makeHome(Option.some(JSON.stringify({})))
      const expectedDefault = path.join(unconfigured.home.cwd, ".local", "libexec", "EldAppleReminders.app")

      const defaultOut = yield* runCli(["build"], fake, unconfigured.layer).pipe(Effect.provide(buildSpawner))

      expect(JSON.parse(defaultOut)).toEqual({ helper: expectedDefault })
      expect(
        yield* fs.readFileString(path.join(expectedDefault, "Contents", "MacOS", "eld-apple-reminders"))
      ).toBe("built-binary")
      expect(yield* fs.readFileString(path.join(expectedDefault, "Contents", "Info.plist"))).toContain(
        "dev.eld.apple-reminders"
      )

      const overrideDir = yield* fs.makeTempDirectoryScoped({ prefix: "eld-reminders-override-" })
      const customHelper = path.join(overrideDir, "custom-helper")
      const configured = yield* makeHome(settingsFor({ lists: ["Eld"], helper: customHelper }))

      const customOut = yield* runCli(["build"], fake, configured.layer).pipe(Effect.provide(buildSpawner))

      expect(JSON.parse(customOut)).toEqual({ helper: customHelper })
      expect(yield* fs.readFileString(customHelper)).toBe("built-binary")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
