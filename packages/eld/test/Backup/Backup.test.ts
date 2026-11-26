import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, Option, Path, Ref, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Settings, Time, Trigger } from "eld"
import * as Backup from "eld/Backup/Backup"
import * as Repo from "eld/Backup/Repo"
import { Home } from "eld/Home"
import { account, git, settled } from "./account.ts"

const TOKEN = "github_pat_never_seen_anywhere"

const backup = Schema.decodeSync(Settings.Backup)({ to: "/remote.git", every: 60 })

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

  const agentDir = yield* settled(home, Option.some({ to: remote, token: TOKEN }))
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

      expect(settings).not.toContain(TOKEN)
      expect(settings).not.toContain("hunter2")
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

      expect(error.message).toContain("eld.json has no `backup`")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
