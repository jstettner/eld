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

class NotStopped extends Schema.TaggedError<NotStopped>()("NotStopped", {}) {
  override get message(): string {
    return "eld's old service didn't stop within 10 seconds"
  }
}

const ExitCode = Schema.Int.pipe(Schema.brand("ExitCode"))

class NotStarted extends Schema.TaggedError<NotStarted>()("NotStarted", {
  exitCode: ExitCode
}) {
  override get message(): string {
    return `launchctl couldn't start eld's service (exit code ${this.exitCode})`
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

const service = `${domain}/${Agent.LABEL}`

const stop = launchctl(["bootout", service]).pipe(
  Effect.andThen(
    launchctl(["print", service]).pipe(
      Effect.repeat({ until: (code) => code !== 0, schedule: Schedule.spaced("200 millis") }),
      Effect.timeoutOrElse({
        duration: "10 seconds",
        orElse: () => Effect.fail(new LaunchdError({ reason: new NotStopped({}) }))
      })
    )
  )
)

const plistFile = Effect.gen(function*() {
  const path = yield* Path.Path
  const home = yield* Home

  return path.join(home.cwd, "Library", "LaunchAgents", `${Agent.LABEL}.plist`)
})

export const install = Effect.fn("Launchd.install")(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* Home
  const target = yield* plistFile
  const searchPath = yield* Config.String("PATH").pipe(Config.withDefault("/usr/bin:/bin:/usr/sbin:/sbin"))

  const launch = yield* Schema.decodeEffect(Agent.Launch)({
    bin: fileURLToPath(new URL("../bin.ts", import.meta.url)),
    cwd: home.cwd,
    log: path.join(home.root, "eld.log"),
    environment: { PATH: searchPath, ELD_HOME: home.root }
  }).pipe(Effect.orDie)

  yield* fs.makeDirectory(home.root, { recursive: true }).pipe(
    Effect.andThen(fs.makeDirectory(path.dirname(target), { recursive: true })),
    Effect.andThen(fs.writeFileString(target, Agent.plist(launch))),
    Effect.mapError(FileError.unwritable(target))
  )

  yield* stop

  const code = yield* launchctl(["bootstrap", domain, target])

  if (code !== 0) return yield* new LaunchdError({ reason: new NotStarted({ exitCode: ExitCode.make(code) }) })

  return { target, log: launch.log }
})

export const uninstall = Effect.fn("Launchd.uninstall")(function*() {
  const fs = yield* FileSystem.FileSystem
  const target = yield* plistFile

  yield* stop
  yield* fs.remove(target, { force: true }).pipe(
    Effect.mapError(FileError.unwritable(target))
  )

  return target
})
