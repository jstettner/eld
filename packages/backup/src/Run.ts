import { Effect, type Redacted } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import * as BackupError from "./BackupError.ts"

export type Environment = Readonly<Record<string, string | Redacted.Redacted<string>>>

export const exitCode = Effect.fn("Run.exitCode")(
  function*(command: string, args: ReadonlyArray<string>, env: Environment = {}) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

    return yield* spawner.exitCode(ChildProcess.make(command, args, { env, extendEnv: true })).pipe(
      Effect.mapError(BackupError.notRun([command, ...args]))
    )
  }
)

export const succeed = Effect.fn("Run.succeed")(
  function*(command: string, args: ReadonlyArray<string>, env: Environment = {}) {
    const code = yield* exitCode(command, args, env)

    if (code !== 0) return yield* BackupError.failed([command, ...args], code)
  }
)
