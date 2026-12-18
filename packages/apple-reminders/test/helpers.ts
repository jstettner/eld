import { Effect, FileSystem, Layer, Match, Option, Path, Predicate, Sink, Stream } from "effect"
import { ChildProcessSpawner } from "effect/process"
import { Home } from "eld/Home"
import { Directory, File } from "eld/Paths"

export const makeHome = Effect.fn("makeHome")(function*(settingsJson: Option.Option<string> = Option.none()) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const cwd = Directory.make(yield* fs.makeTempDirectoryScoped({ prefix: "eld-reminders-home-" }))
  const root = Directory.make(path.join(cwd, ".eld"))
  const settings = File.make(path.join(root, "eld.json"))

  yield* fs.makeDirectory(root, { recursive: true })

  if (Option.isSome(settingsJson)) yield* fs.writeFileString(settings, settingsJson.value)

  const home = Home.of({
    root,
    settings,
    secrets: File.make(path.join(root, "secrets.json")),
    jobs: Directory.make(path.join(root, "jobs")),
    state: File.make(path.join(root, "state.json")),
    signals: Directory.make(path.join(root, "signals")),
    calibration: Directory.make(path.join(root, "calibration")),
    sessions: Directory.make(path.join(root, "sessions")),
    runs: Directory.make(path.join(root, "runs")),
    socket: File.make(path.join(root, "eld.sock")),
    cwd
  })

  return { home, layer: Layer.succeed(Home, home) }
})

const makeHandle = (exitCode: number, stderr = "") =>
  ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(exitCode)),
    isRunning: Effect.succeed(false),
    kill: () => Effect.void,
    stdin: Sink.drain,
    stdout: Stream.empty,
    stderr: stderr === "" ? Stream.empty : Stream.make(new TextEncoder().encode(stderr)),
    all: Stream.empty,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.succeed(Effect.void)
  })

export const makeFakeBuildSpawner = (
  fs: FileSystem.FileSystem,
  invocations: Array<{ readonly program: string; readonly args: ReadonlyArray<string> }> = []
) =>
  Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make((command) =>
      Match.valueTags(command, {
        StandardCommand: (std) => {
          const args = std.args.map((arg) => (Predicate.isString(arg) ? arg : String(arg)))

          invocations.push({ program: std.command, args })

          if (std.command === "swiftc") {
            const outIndex = args.indexOf("-o")
            const staged = outIndex === -1 ? undefined : args[outIndex + 1]

            if (staged !== undefined) {
              return fs.writeFileString(staged, "built-binary").pipe(Effect.as(makeHandle(0)))
            }
          }

          return Effect.succeed(makeHandle(0))
        },
        PipedCommand: () => Effect.succeed(makeHandle(1))
      })
    )
  )
