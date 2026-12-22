import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Fiber, FileSystem, Layer, Option, Path, Ref, Schedule, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Extension, Settings, Time, Trigger } from "eld"
import { Home } from "eld/Home"
import * as Backup from "../src/Backup.ts"
import * as Config from "../src/Config.ts"
import backupSensor from "../src/eld.ts"
import * as Repo from "../src/Repo.ts"
import { account, git, settled } from "./account.ts"

const TOKEN = "github_pat_never_seen_anywhere"

const backup = Schema.decodeSync(Config.Config)({ to: "/remote.git", every: 60 })

const at = (minutes: number) => Time.EpochMillis.make(minutes * 60_000)

const succeeded = (minutes: number) =>
  Backup.LastRun.cases.Succeeded.make({ at: at(minutes), outcome: Repo.Outcome.cases.Unchanged.make({}) })

describe("Backup.plan", () => {
  it("backs up right away the first time, then every so many minutes after the last run", () => {
    expect(Backup.plan(backup, Option.none(), at(0))).toEqual(Trigger.Plan.cases.Run.make({}))
    expect(Backup.plan(backup, Option.some(succeeded(0)), at(30))).toEqual(
      Trigger.Plan.cases.Wait.make({ until: at(60) })
    )
    expect(Backup.plan(backup, Option.some(succeeded(0)), at(61))).toEqual(Trigger.Plan.cases.Run.make({}))
  })
})

const backingUp = Effect.fn(function*(remoteExists: boolean) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const real = yield* ChildProcessSpawner.ChildProcessSpawner
  const home = yield* account()
  const remote = path.join(yield* fs.makeTempDirectoryScoped(), "remote.git")

  if (remoteExists) git(path.dirname(remote), "init", "-q", "--bare", remote)

  const agentDir = yield* settled(
    home,
    Option.some({ to: remote, token: TOKEN, include: [".pi/agent/web-search.json"] })
  )

  yield* fs.writeFileString(path.join(agentDir, "web-search.json"), "{\"provider\":\"exa\"}\n")

  const commands = yield* Ref.make<ReadonlyArray<string>>([])

  const spawner = ChildProcessSpawner.make((command) =>
    Effect.flatMap(
      Ref.update(commands, (all) =>
        ChildProcess.isStandardCommand(command) ? [...all, [command.command, ...command.args].join(" ")] : all),
      () =>
        real.spawn(command)
    )
  )

  const services = Layer.mergeAll(
    Layer.succeed(Home, home),
    Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner)
  )

  return { home, remote, agentDir, commands, services }
})

describe("Backup.run", () => {
  it.effect("backs eld up to its remote with the vault's history, and never writes the token anywhere", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const { home, remote, agentDir, commands, services } = yield* backingUp(true)

      const first = yield* Backup.run(agentDir).pipe(Effect.provide(services))
      const second = yield* Backup.run(agentDir).pipe(Effect.provide(services))

      expect([first._tag, second._tag]).toEqual(["Committed", "Unchanged"])
      expect(git(remote, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").toSorted()).toEqual([
        "main",
        "notes/notes/main"
      ])
      expect(git(remote, "rev-list", "--count", "main")).toBe("1")

      const settings = git(remote, "show", "main:snapshot/home/eld.json")
      const webSearch = git(remote, "show", "main:snapshot/included/.pi/agent/web-search.json")

      expect(settings).not.toContain(TOKEN)
      expect(settings).not.toContain("hunter2")
      expect(webSearch).toBe("{\"provider\":\"exa\"}")
      expect((yield* Ref.get(commands)).join("\n")).not.toContain(TOKEN)
      expect(yield* fs.readFileString(path.join(home.cwd, ".eld-backup", "last.json"))).not.toContain(TOKEN)
      expect(git(path.join(home.cwd, ".eld-backup", "repo"), "config", "--list")).not.toContain("extraheader")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("records a backup that fails, and says so in status", () =>
    Effect.gen(function*() {
      const { agentDir, services } = yield* backingUp(false)

      const error = yield* Backup.run(agentDir).pipe(Effect.provide(services), Effect.flip)
      const status = yield* Backup.status().pipe(Effect.provide(services))

      expect(error.message).toContain("git clone")
      expect(Backup.summary(status.last)).toContain("failed")
      expect(Backup.summary(status.last)).not.toContain(TOKEN)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("says what to add when eld.json has no backup", () =>
    Effect.gen(function*() {
      const home = yield* account()

      const error = yield* Backup.run().pipe(Effect.provideService(Home, home), Effect.flip)

      expect(error.message).toContain("packages.backup.config")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})

describe("backup sensor", () => {
  it.live("runs as an eld sensor and backs up when due", () =>
    Effect.gen(function*() {
      const { home, remote } = yield* backingUp(true)

      expect(Extension.isSensor(backupSensor)).toBe(true)

      const fiber = yield* Effect.forkChild(
        backupSensor.run(Settings.ExtensionConfig.make({ to: remote, token: TOKEN }), {
          storage: home.root,
          emit: () => Effect.die("unused"),
          cancel: () => Effect.die("unused")
        }).pipe(Effect.scoped, Effect.provideService(Home, home))
      )

      yield* Backup.last().pipe(
        Effect.provideService(Home, home),
        Effect.filterOrFail(Option.isSome, () => "waiting"),
        Effect.retry({ schedule: Schedule.spaced("20 millis"), times: 200 })
      )

      yield* Fiber.interrupt(fiber)

      expect(git(remote, "rev-list", "--count", "main")).toBe("1")
    }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, FetchHttpClient.layer])))
})
