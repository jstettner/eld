import { Effect, FileSystem, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import * as Config from "./Config.ts"
import * as Outbound from "./Outbound.ts"

const PROGRAM = "/usr/bin/shortcuts"

const ExitCode = Schema.Int.pipe(Schema.brand("ExitCode"))

class NotRun extends Schema.TaggedError<NotRun>()("NotRun", { cause: Schema.Defect() }) {
  override get message(): string {
    return "couldn't be run"
  }
}

class Exited extends Schema.TaggedError<Exited>()("Exited", { exitCode: ExitCode }) {
  override get message(): string {
    return `failed (exit code ${this.exitCode})`
  }
}

class TimedOut extends Schema.TaggedError<TimedOut>()("TimedOut", {}) {
  override get message(): string {
    return "didn't finish within a minute"
  }
}

export class ShortcutError extends Schema.TaggedError<ShortcutError>()("ShortcutError", {
  shortcut: Config.ShortcutName,
  reason: Schema.Union([NotRun, Exited, TimedOut])
}) {
  override get message(): string {
    return `the shortcut "${this.shortcut}" ${this.reason.message}`
  }
}

const Recipients = Schema.Union([Config.Handle, Schema.NonEmptyArray(Config.Handle)])

const Input = Schema.Struct({ to: Recipients, text: Outbound.Part }).annotate({ identifier: "ShortcutInput" })

const encodeInput = Schema.encodeEffect(Schema.fromJsonString(Input))

export const make = Effect.fn("Shortcut.make")(function*(shortcut: Config.ShortcutName) {
  const fs = yield* FileSystem.FileSystem
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const failed = (reason: ShortcutError["reason"]) => new ShortcutError({ shortcut, reason })
  const notRun = (cause: unknown) => failed(new NotRun({ cause }))

  const run = Effect.fn("Shortcut.run")(
    function*(to: typeof Recipients.Type, text: Outbound.Part) {
      const input = yield* fs.makeTempFileScoped({ prefix: "eld-", suffix: ".json" }).pipe(Effect.mapError(notRun))
      const json = yield* encodeInput({ to, text }).pipe(Effect.orDie)

      yield* fs.writeFileString(input, json, { mode: 0o600 }).pipe(Effect.mapError(notRun))

      const exitCode = yield* spawner.exitCode(ChildProcess.make(PROGRAM, ["run", shortcut, "--input-path", input]))
        .pipe(
          Effect.mapError(notRun),
          Effect.timeoutOrElse({ duration: "1 minute", orElse: () => Effect.fail(failed(new TimedOut({}))) })
        )

      if (exitCode !== 0) return yield* failed(new Exited({ exitCode: ExitCode.make(exitCode) }))
    },
    Effect.scoped
  )

  const send = Effect.fn("Shortcut.send")(
    function*(target: Outbound.Target, text: Outbound.Message) {
      const to = Outbound.Target.match(target, {
        Direct: ({ to: recipient }) => recipient,
        Group: ({ recipients }) => recipients
      })

      yield* Effect.forEach(Outbound.parts(text), (part) => run(to, part), { discard: true })
    }
  )

  return { send }
})
