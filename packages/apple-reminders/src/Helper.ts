import { type Duration, Effect, FileSystem, Option, Path, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Home } from "eld/Home"
import { File } from "eld/Paths"
import { ExitCode } from "eld/Process"
import { fileURLToPath } from "node:url"
import * as Config from "./Config.ts"
import * as Errors from "./Errors.ts"

const BUNDLE_IDENTIFIER = "dev.eld.apple-reminders"

const BUNDLE_NAME = "EldAppleReminders.app"

const EXECUTABLE_NAME = "eld-apple-reminders"

export const isAppBundle = (helper: File): boolean => helper.endsWith(".app")

const swiftFiles = () => [
  fileURLToPath(new URL("../swift/Codec.swift", import.meta.url)),
  fileURLToPath(new URL("../swift/main.swift", import.meta.url))
]

const infoPlist = () => fileURLToPath(new URL("../swift/Info.plist", import.meta.url))

const spawnFailed = (cause: unknown) => Errors.fail(new Errors.HelperFailed({ step: "spawn", cause }))

export const resolvePath = (configured: Option.Option<File>): Effect.Effect<File, never, Home | Path.Path> =>
  Option.match(configured, {
    onNone: () =>
      Effect.gen(function*() {
        const home = yield* Home
        const path = yield* Path.Path

        return File.make(path.join(home.cwd, ".local", "libexec", BUNDLE_NAME))
      }),
    onSome: Effect.succeed
  })

export const configuredPath = Effect.fn("Helper.configuredPath")(function*() {
  const configured = yield* Config.read().pipe(
    Effect.map((config) => Option.fromNullishOr(config.helper)),
    Effect.catchReason("AppleRemindersError", "NotConfigured", () => Effect.succeed(Option.none<File>()))
  )

  return yield* resolvePath(configured)
})

export const exec = Effect.fn("Helper.exec")(
  function*(program: string, args: ReadonlyArray<string>, timeout: Duration.Input) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const handle = yield* spawner.spawn(ChildProcess.make(program, args)).pipe(Effect.mapError(spawnFailed))

    const [stdout, stderr, exitCode] = yield* Effect.all(
      [
        handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
        handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
        handle.exitCode
      ],
      { concurrency: "unbounded" }
    ).pipe(
      Effect.mapError(spawnFailed),
      Effect.timeoutOrElse({
        duration: timeout,
        orElse: () => Effect.fail(Errors.fail(new Errors.TimedOut({})))
      })
    )

    return { stdout, stderr, exitCode: ExitCode.make(exitCode) }
  },
  Effect.scoped
)

const runBuildStep = (program: string, args: ReadonlyArray<string>) =>
  exec(program, args, "2 minutes").pipe(
    Effect.flatMap(({ exitCode }) =>
      exitCode === 0 ? Effect.void : Effect.fail(Errors.fail(new Errors.HelperFailed({ step: "build", exitCode })))
    )
  )

export const build = Effect.fn("Helper.build")(
  function*(target: File) {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const parent = path.dirname(target)

    yield* fs.makeDirectory(parent, { recursive: true }).pipe(Effect.mapError(spawnFailed))

    const staging = yield* fs.makeTempDirectoryScoped({ directory: parent, prefix: ".eld-apple-reminders-" }).pipe(
      Effect.mapError(spawnFailed)
    )

    const backup = path.join(staging, "previous")
    let staged: string

    if (isAppBundle(target)) {
      staged = path.join(staging, BUNDLE_NAME)

      const contents = path.join(staged, "Contents")
      const macos = path.join(contents, "MacOS")
      const executable = path.join(macos, EXECUTABLE_NAME)

      yield* fs.makeDirectory(macos, { recursive: true }).pipe(Effect.mapError(spawnFailed))
      yield* runBuildStep("swiftc", ["-O", "-o", executable, ...swiftFiles()])
      yield* fs.copyFile(infoPlist(), path.join(contents, "Info.plist")).pipe(Effect.mapError(spawnFailed))
      yield* runBuildStep("codesign", ["--force", "--deep", "--sign", "-", "--identifier", BUNDLE_IDENTIFIER, staged])
    } else {
      staged = path.join(staging, EXECUTABLE_NAME)

      yield* runBuildStep("swiftc", [
        "-O",
        "-Xlinker",
        "-sectcreate",
        "-Xlinker",
        "__TEXT",
        "-Xlinker",
        "__info_plist",
        "-Xlinker",
        infoPlist(),
        "-o",
        staged,
        ...swiftFiles()
      ])

      yield* runBuildStep("codesign", ["--force", "--sign", "-", "--identifier", BUNDLE_IDENTIFIER, staged])
    }

    const existed = yield* fs.exists(target).pipe(Effect.mapError(spawnFailed))

    if (existed) yield* fs.rename(target, backup).pipe(Effect.mapError(spawnFailed))

    yield* fs.rename(staged, target).pipe(
      Effect.tapError(() => existed ? fs.rename(backup, target).pipe(Effect.ignore) : Effect.void),
      Effect.mapError(spawnFailed)
    )
  },
  Effect.scoped
)
