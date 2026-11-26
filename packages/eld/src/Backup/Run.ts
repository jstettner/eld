import { Effect } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import * as BackupError from "./BackupError.ts"

export const exitCode = Effect.fn("Run.exitCode")(function*(command: string, args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

  return yield* spawner.exitCode(ChildProcess.make(command, args)).pipe(
    Effect.mapError(BackupError.notRun([command, ...args]))
  )
})

export const succeed = Effect.fn("Run.succeed")(function*(command: string, args: ReadonlyArray<string>) {
  const code = yield* exitCode(command, args)

  if (code !== 0) return yield* BackupError.failed([command, ...args], code)
})
