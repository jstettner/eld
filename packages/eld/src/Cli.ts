import { getAgentDir } from "@earendil-works/pi-coding-agent"
import { Clock, Console, Effect, FileSystem, Option, Redacted, Stdio, Stream } from "effect"
import { Argument, Command, Flag, Prompt } from "effect/cli"
import { ChildProcess } from "effect/process"
import * as Archive from "./Backup/Archive.ts"
import * as Backup from "./Backup/Backup.ts"
import * as BackupError from "./Backup/BackupError.ts"
import * as Repo from "./Backup/Repo.ts"
import * as Daemon from "./Daemon.ts"
import * as Extension from "./Extension.ts"
import * as Interactive from "./Interactive.ts"
import * as Job from "./Job/Job.ts"
import * as State from "./Job/State.ts"
import * as StateFile from "./Job/StateFile.ts"
import * as Trigger from "./Job/Trigger.ts"
import { Directory } from "./Paths.ts"
import * as Relay from "./Relay.ts"
import * as Secrets from "./Secrets/Secrets.ts"
import * as SecretsFile from "./Secrets/SecretsFile.ts"
import * as Launchd from "./Service/Launchd.ts"
import * as Thread from "./Thread/Thread.ts"
import * as Time from "./Time.ts"

const start = Command.make("start", {}, () => Daemon.start).pipe(
  Command.withDescription("Run due jobs until stopped")
)

const run = Command.make(
  "run",
  { name: Argument.String("job").pipe(Argument.withSchema(Job.Name), Argument.withDescription("The job's name")) },
  Effect.fn(function*({ name }) {
    const all = yield* Daemon.runnable()
    const found = Option.fromNullishOr(all.find(({ job }) => job.name === name))

    if (Option.isNone(found)) return yield* Console.error(`No runnable job named ${name}`)

    yield* Daemon.runNow(found.value)
  })
).pipe(Command.withDescription("Run a job now, whatever its schedule"))

const when = (job: Job.Job, state: State.State, at: Time.EpochMillis): string => {
  const plan = Trigger.Plan.match(State.plan(state, job, at), {
    Run: () => "due",
    Wait: ({ until }) => new Date(until).toISOString(),
    Idle: () => "waiting for a signal"
  })

  return Trigger.Trigger.match(job.trigger, {
    Cron: () => plan,
    Every: () => plan,
    Signals: ({ kinds }) => `${plan}, on ${kinds.join(", ")} (${State.waiting(state, job).length} waiting)`
  })
}

const jobs = Command.make(
  "jobs",
  {},
  Effect.fn(function*() {
    const all = (yield* Daemon.runnable()).map(({ job }) => job)
    const state = yield* StateFile.read()
    const at = Time.EpochMillis.make(yield* Clock.currentTimeMillis)

    yield* Effect.forEach(all, (job) => Console.log(`${job.name}\t${when(job, state, at)}`))
  })
).pipe(Command.withDescription("List jobs and when each runs next"))

const install = Command.make(
  "install",
  {},
  Effect.fn(function*() {
    const { target, log } = yield* Launchd.install()

    yield* Console.log(`Installed ${target}. eld now runs whenever you're logged in; it logs to ${log}.`)
  })
).pipe(Command.withDescription("Run eld as a launchd service in this account's login session"))

const uninstall = Command.make(
  "uninstall",
  {},
  Effect.fn(function*() {
    yield* Console.log(`Removed ${yield* Launchd.uninstall()}.`)
  })
).pipe(Command.withDescription("Stop eld's launchd service and remove it"))

const send = Command.make(
  "send",
  {
    to: Flag.String("to").pipe(
      Flag.withSchema(Extension.Recipient),
      Flag.withDescription("Who to send to; defaults to the listener's home"),
      Flag.optional
    ),
    text: Argument.String("text").pipe(Argument.withSchema(Thread.Text), Argument.withDescription("What to send"))
  },
  Effect.fn(function*({ to, text }) {
    yield* Relay.send(to, text)
  })
).pipe(Command.withDescription("Send a message through eld's listener, with no model involved"))

const agentDir = () => Directory.make(getAgentDir())

const temporary = Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem

  return Directory.make(yield* fs.makeTempDirectoryScoped({ prefix: "eld-" }).pipe(Effect.orDie))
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

    yield* Console.error(
      `Restored eld's data${
        manifest.extras.map((extra) => `, ${extra.path}`).join("")
      }. Put back what backups leave out: listener secrets in eld.json (shown as <redacted>), and pi's login.`
    )
  }, Effect.scoped)
).pipe(Command.withDescription("Restore a backup from stdin into an account eld hasn't set up yet"))

const backupRun = Command.make(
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
).pipe(Command.withDescription("Back up now, to the remote in eld.json's `backup`"))

const backupStatus = Command.make(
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

const backup = Command.make("backup").pipe(
  Command.withDescription("Back up eld to the git remote in eld.json's `backup`"),
  Command.withSubcommands([backupRun, backupStatus])
)

const secretName = Argument.String("name").pipe(
  Argument.withSchema(Secrets.Name),
  Argument.withDescription("The secret's name: lowercase letters, digits and dashes")
)

const secretValue = Effect.gen(function*() {
  const stdio = yield* Stdio.Stdio

  if (yield* stdio.stdinIsTerminal) return yield* Prompt.run(Prompt.Hidden({ message: "Value (not shown)" }))

  const text = yield* stdio.stdin.pipe(Stream.decodeText(), Stream.mkString)

  return Redacted.make(text.replace(/\r?\n$/, ""))
})

const secretSet = Command.make(
  "set",
  { name: secretName },
  Effect.fn(function*({ name }) {
    const value = yield* secretValue

    if (Redacted.value(value).trim() === "") return yield* Console.error("Nothing to save: the value was empty.")

    yield* SecretsFile.set(name, value)
    yield* Console.log(`Saved the secret ${name}. Refer to it in eld.json as { "secret": "${name}" }.`)
  })
).pipe(Command.withDescription("Save a secret, typed without echo or piped on stdin"))

const secretList = Command.make(
  "list",
  {},
  Effect.fn(function*() {
    yield* Effect.forEach(yield* SecretsFile.names, (name) => Console.log(name))
  })
).pipe(Command.withDescription("List the names of saved secrets, never their values"))

const secretRemove = Command.make(
  "remove",
  { name: secretName },
  Effect.fn(function*({ name }) {
    yield* SecretsFile.remove(name)
    yield* Console.log(`Removed the secret ${name}.`)
  })
).pipe(Command.withDescription("Remove a saved secret"))

const secret = Command.make("secret").pipe(
  Command.withDescription("Keep secrets out of eld.json, in secrets.json, which backups leave out"),
  Command.withSubcommands([secretSet, secretList, secretRemove])
)

export const eld = Command.make("eld", {}, () => Interactive.open()).pipe(
  Command.withDescription("Opens your main session; its subcommands keep pi agents running unattended"),
  Command.withSubcommands([start, run, jobs, install, uninstall, send, exportArchive, importArchive, backup, secret])
)
