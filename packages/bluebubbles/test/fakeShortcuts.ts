import { Effect, FileSystem, Ref, Schema, Sink, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

const Input = Schema.fromJsonString(
  Schema.Struct({ to: Schema.Union([Schema.String, Schema.Array(Schema.String)]), text: Schema.String })
)

const decodeInput = Schema.decodeUnknownEffect(Input)

export interface Run {
  readonly program: string
  readonly args: ReadonlyArray<string>
  readonly input: typeof Input.Type
}

export const fakeShortcuts = Effect.fn("fakeShortcuts")(function*(exitCode: number) {
  const fs = yield* FileSystem.FileSystem
  const runs = yield* Ref.make<ReadonlyArray<Run>>([])

  const spawner = ChildProcessSpawner.make((command) =>
    Effect.gen(function*() {
      if (!ChildProcess.isStandardCommand(command)) return yield* Effect.die("a piped command")

      const args = command.args.map(String)
      const file = args[args.indexOf("--input-path") + 1] ?? ""
      const input = yield* fs.readFileString(file).pipe(Effect.flatMap(decodeInput), Effect.orDie)

      yield* Ref.update(runs, (all) => [...all, { program: command.command, args, input }])

      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(exitCode)),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        stdin: Sink.drain,
        stdout: Stream.empty,
        stderr: Stream.empty,
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void)
      })
    })
  )

  return { spawner, runs }
})
