import { Effect, FileSystem, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import type { Thread } from "eld"
import * as Config from "./Config.ts"
import * as Outbound from "./Outbound.ts"
import * as Wire from "./Wire.ts"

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

class NotDirect extends Schema.TaggedError<NotDirect>()("NotDirect", { chat: Wire.ChatGuid }) {
  override get message(): string {
    return `can only text one person, and ${this.chat} isn't a direct chat`
  }
}

export class ShortcutError extends Schema.TaggedError<ShortcutError>()("ShortcutError", {
  shortcut: Config.ShortcutName,
  reason: Schema.Union([NotRun, Exited, TimedOut, NotDirect])
}) {
  override get message(): string {
    return `the shortcut "${this.shortcut}" ${this.reason.message}`
  }
}

const Input = Schema.Struct({ to: Config.Handle, text: Outbound.Part }).annotate({ identifier: "ShortcutInput" })

const encodeInput = Schema.encodeEffect(Schema.fromJsonString(Input))

export const make = Effect.fn("Shortcut.make")(function*(shortcut: Config.ShortcutName) {
  const fs = yield* FileSystem.FileSystem
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const failed = (reason: ShortcutError["reason"]) => new ShortcutError({ shortcut, reason })
  const notRun = (cause: unknown) => failed(new NotRun({ cause }))

  const run = Effect.fn("Shortcut.run")(
    function*(to: Config.Handle, text: Outbound.Part) {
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
    function*(chat: Wire.ChatGuid, text: Thread.Reply | Thread.Text | Outbound.Notice) {
      const to = yield* Effect.fromOption(Outbound.handleOf(chat)).pipe(
        Effect.mapError(() => failed(new NotDirect({ chat })))
      )

      yield* Effect.forEach(Outbound.parts(text), (part) => run(to, part), { discard: true })
    }
  )

  return { send }
})
