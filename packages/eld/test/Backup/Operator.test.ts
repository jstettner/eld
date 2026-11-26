import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, Path, Ref, Sink, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Time } from "eld"
import * as Archive from "eld/Backup/Archive"
import * as Operator from "eld/Backup/Operator"
import { Account, Remote } from "eld/Backup/Setup"
import { Home } from "eld/Home"
import { Directory } from "eld/Paths"
import { execFileSync } from "node:child_process"
import { account, git, settled } from "./account.ts"

const agent = Account.make("eld")

const operatorWith = Effect.fn(function*(exitCode: number) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const real = yield* ChildProcessSpawner.ChildProcessSpawner

  const eld = yield* account()
  const staged = yield* fs.makeTempDirectoryScoped()

  yield* Archive.stage(Directory.make(staged), yield* settled(eld)).pipe(Effect.provideService(Home, eld))

  const archive = execFileSync("tar", ["-C", staged, "-cf", "-", "."])
  const operator = yield* account()
  const remote = path.join(operator.cwd, "remote.git")
  const place = path.join(operator.cwd, ".eld-backup", agent)

  git(operator.cwd, "init", "-q", "--bare", remote)
  yield* fs.makeDirectory(place, { recursive: true })
  git(place, "clone", "-q", remote, "repo")
  git(path.join(place, "repo"), "symbolic-ref", "HEAD", "refs/heads/main")
  yield* fs.writeFileString(
    path.join(place, "backup.json"),
    JSON.stringify({ account: agent, remote: Remote.make(remote), every: Time.Minutes.make(240) })
  )

  const sudo = yield* Ref.make<ReadonlyArray<ReadonlyArray<string>>>([])

  const spawner = ChildProcessSpawner.make((command) => {
    if (!ChildProcess.isStandardCommand(command) || command.command !== "sudo") return real.spawn(command)

    return Ref.update(sudo, (all) => [...all, command.args.map(String)]).pipe(
      Effect.as(ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(exitCode)),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        stdin: Sink.drain,
        stdout: exitCode === 0 ? Stream.make(new Uint8Array(archive)) : Stream.empty,
        stderr: Stream.empty,
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void)
      }))
    )
  })

  const services = Layer.mergeAll(
    Layer.succeed(Home, operator),
    Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner)
  )

  return { services, remote, sudo }
})

const branches = (remote: string) =>
  git(remote, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").toSorted()

describe("Operator.run", () => {
  it.effect("asks the agent account for its export, as itself, and pushes it with the vault's history", () =>
    Effect.gen(function*() {
      const { services, remote, sudo } = yield* operatorWith(0)

      yield* Operator.run(agent).pipe(Effect.provide(services))

      const [args] = yield* Ref.get(sudo)

      expect(args).toEqual(expect.arrayContaining(["-n", "-H", "-u", "eld", "export"]))
      expect(branches(remote)).toEqual(["main", "notes/notes/main"])
      expect(git(remote, "show", "main:snapshot/home/jobs/brief.md")).toContain("Go.")
      expect(git(remote, "show", "main:snapshot/home/eld.json")).not.toContain("hunter2")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("commits only when something changed, and says how the last run went", () =>
    Effect.gen(function*() {
      const { services, remote } = yield* operatorWith(0)

      expect((yield* Operator.run(agent).pipe(Effect.provide(services)))._tag).toBe("Committed")
      expect((yield* Operator.run(agent).pipe(Effect.provide(services)))._tag).toBe("Unchanged")
      expect(git(remote, "rev-list", "--count", "main")).toBe("1")

      const { last } = yield* Operator.status(agent).pipe(Effect.provide(services), Effect.orDie)

      expect(Operator.lastSummary(last)).toContain("nothing changed")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("commits nothing when the export fails, and records the failure", () =>
    Effect.gen(function*() {
      const { services, remote } = yield* operatorWith(1)

      const error = yield* Operator.run(agent).pipe(Effect.provide(services), Effect.flip)

      expect(error.message).toContain("exit code 1")
      expect(branches(remote)).toEqual([""])

      const { last } = yield* Operator.status(agent).pipe(Effect.provide(services), Effect.orDie)

      expect(Operator.lastSummary(last)).toContain("failed")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
