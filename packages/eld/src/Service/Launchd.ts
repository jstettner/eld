import { Config, Effect, FileSystem, Path, Schedule, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { userInfo } from "node:os"
import { fileURLToPath } from "node:url"
import * as FileError from "../FileError.ts"
import { Home } from "../Home.ts"
import * as Agent from "./Agent.ts"

class NotRun extends Schema.TaggedError<NotRun>()("NotRun", {
  cause: Schema.Defect()
}) {
  override get message(): string {
    return "launchctl couldn't be run"
  }
}

class NotStopped extends Schema.TaggedError<NotStopped>()("NotStopped", { label: Agent.Label }) {
  override get message(): string {
    return `the old ${this.label} service didn't stop within 10 seconds`
  }
}

const ExitCode = Schema.Int.pipe(Schema.brand("ExitCode"))

class NotStarted extends Schema.TaggedError<NotStarted>()("NotStarted", {
  label: Agent.Label,
  exitCode: ExitCode
}) {
  override get message(): string {
    return `launchctl couldn't start the ${this.label} service (exit code ${this.exitCode})`
  }
}

class LaunchdError extends Schema.TaggedError<LaunchdError>()("LaunchdError", {
  reason: Schema.Union([NotRun, NotStopped, NotStarted])
}) {
  override get message(): string {
    return this.reason.message
  }
}

const domain = `gui/${userInfo().uid}`

const launchctl = Effect.fn("Launchd.launchctl")(function*(args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

  return yield* spawner.exitCode(ChildProcess.make("launchctl", args)).pipe(
    Effect.mapError((cause) => new LaunchdError({ reason: new NotRun({ cause }) }))
  )
})

const stop = (label: Agent.Label) =>
  launchctl(["bootout", `${domain}/${label}`]).pipe(
    Effect.andThen(
      launchctl(["print", `${domain}/${label}`]).pipe(
        Effect.repeat({ until: (code) => code !== 0, schedule: Schedule.spaced("200 millis") }),
        Effect.timeoutOrElse({
          duration: "10 seconds",
          orElse: () => Effect.fail(new LaunchdError({ reason: new NotStopped({ label }) }))
        })
      )
    )
  )

const plistFile = Effect.fn("Launchd.plistFile")(function*(label: Agent.Label) {
  const path = yield* Path.Path
  const home = yield* Home

  return path.join(home.cwd, "Library", "LaunchAgents", `${label}.plist`)
})

export const bin = fileURLToPath(new URL("../bin.ts", import.meta.url))

export const searchPath = Config.String("PATH").pipe(Config.withDefault("/usr/bin:/bin:/usr/sbin:/sbin"))

export const load = Effect.fn("Launchd.load")(function*(launch: Agent.Launch) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const target = yield* plistFile(launch.label)

  yield* fs.makeDirectory(path.dirname(target), { recursive: true }).pipe(
    Effect.andThen(fs.makeDirectory(path.dirname(launch.log), { recursive: true })),
    Effect.andThen(fs.writeFileString(target, Agent.plist(launch))),
    Effect.mapError(FileError.unwritable(target))
  )

  yield* stop(launch.label)

  const code = yield* launchctl(["bootstrap", domain, target])

  if (code !== 0) {
    return yield* new LaunchdError({
      reason: new NotStarted({ label: launch.label, exitCode: ExitCode.make(code) })
    })
  }

  return target
})

export const unload = Effect.fn("Launchd.unload")(function*(label: Agent.Label) {
  const fs = yield* FileSystem.FileSystem
  const target = yield* plistFile(label)

  yield* stop(label)
  yield* fs.remove(target, { force: true }).pipe(Effect.mapError(FileError.unwritable(target)))

  return target
})

export const loaded = Effect.fn("Launchd.loaded")(function*(label: Agent.Label) {
  return (yield* launchctl(["print", `${domain}/${label}`])) === 0
})

export const install = Effect.fn("Launchd.install")(function*() {
  const path = yield* Path.Path
  const home = yield* Home

  const launch = yield* Schema.decodeEffect(Agent.Launch)({
    label: Agent.LABEL,
    bin,
    arguments: ["start"],
    schedule: Agent.Schedule.cases.Always.make({}),
    cwd: home.cwd,
    log: path.join(home.root, "eld.log"),
    environment: { PATH: yield* searchPath, ELD_HOME: home.root }
  }).pipe(Effect.orDie)

  return { target: yield* load(launch), log: launch.log }
})

export const uninstall = Effect.fn("Launchd.uninstall")(() => unload(Agent.LABEL))
