import { getAgentDir } from "@earendil-works/pi-coding-agent"
import { Console, Effect, FileSystem, Predicate } from "effect"
import { Command } from "effect/cli"
import { ChildProcess } from "effect/process"
import { Trigger } from "eld"
import * as FileError from "eld/FileError"
import { Directory } from "eld/Paths"
import * as Archive from "./Archive.ts"
import * as Backup from "./Backup.ts"
import * as BackupError from "./BackupError.ts"
import * as Repo from "./Repo.ts"

const agentDir = () => Directory.make(getAgentDir())

const temporary = Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem

  return Directory.make(
    yield* fs.makeTempDirectoryScoped({ prefix: "eld-" }).pipe(
      Effect.mapError((error) =>
        FileError.unwritable(
          Predicate.hasProperty(error.reason, "pathOrDescriptor") && Predicate.isString(error.reason.pathOrDescriptor)
            ? error.reason.pathOrDescriptor
            : "a temporary directory"
        )(error)
      )
    )
  )
})

const tar = (args: ReadonlyArray<string>, options: ChildProcess.CommandOptions) =>
  Effect.gen(function*() {
    const code = yield* ChildProcess.make("tar", args, options).pipe(
      Effect.flatMap((handle) => handle.exitCode),
      Effect.scoped,
      Effect.mapError(BackupError.notRun(["tar", ...args]))
    )

    if (code !== 0) return yield* BackupError.failed(["tar", ...args], code)
  })

const exportArchive = Command.make(
  "export",
  {},
  Effect.fn(function*() {
    const staging = yield* temporary

    yield* Archive.stage(staging, agentDir())
    yield* tar(["-C", staging, "-cf", "-", "."], { stdout: "inherit", stderr: "inherit" })
  }, Effect.scoped)
).pipe(Command.withDescription("Write a backup of this eld (secrets left out) to stdout, as a tar archive"))

const importArchive = Command.make(
  "import",
  {},
  Effect.fn(function*() {
    const staging = yield* temporary

    yield* tar(["-x", "-f", "-", "-C", staging], { stdin: "inherit", stderr: "inherit" })

    const manifest = yield* Archive.restore(staging, agentDir())
    const restored = [...manifest.extras.map((extra) => extra.path), ...(manifest.included ?? [])]

    yield* Console.error(
      `Restored eld's data${
        restored.map((item) => `, ${item}`).join("")
      }. Put back what backups leave out: redacted secrets in eld.json, models.json, or mcp.json (shown as <redacted>), and pi's logins.`
    )
  }, Effect.scoped)
).pipe(Command.withDescription("Restore a backup from stdin into an account eld hasn't set up yet"))

const run = Command.make(
  "run",
  {},
  Effect.fn(function*() {
    const outcome = yield* Backup.run()

    yield* Console.log(
      Repo.Outcome.match(outcome, {
        Unchanged: () => "Nothing changed since the last backup.",
        Committed: () => "Backed up."
      })
    )
  })
).pipe(Command.withDescription("Back up now, to the remote in eld.json's `packages.backup.config`"))

const status = Command.make(
  "status",
  {},
  Effect.fn(function*() {
    const { backup, last, next } = yield* Backup.status()

    yield* Console.log(
      [
        `to: ${backup.to}`,
        `every: ${backup.every} minutes`,
        `last: ${Backup.summary(last)}`,
        `next: ${
          Trigger.Plan.match(next, {
            Run: () => "due now",
            Wait: ({ until }) => new Date(until).toISOString(),
            Idle: () => "never"
          })
        }`
      ].join("\n")
    )
  })
).pipe(Command.withDescription("Show where eld backs up and how the last backup went"))

export const backup = Command.make("eld-backup").pipe(
  Command.withDescription("Back up eld to a git remote or export/import a redacted tar archive"),
  Command.withSubcommands([run, status, exportArchive, importArchive])
)
