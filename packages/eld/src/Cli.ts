import { getAgentDir } from "@earendil-works/pi-coding-agent"
import {
  Clock,
  Console,
  Effect,
  FileSystem,
  Option,
  Predicate,
  Record,
  Redacted,
  Result,
  Schema,
  Stdio,
  Stream
} from "effect"
import { Argument, Command, Flag, Prompt } from "effect/cli"
import { ChildProcess } from "effect/process"
import * as Archive from "./Backup/Archive.ts"
import * as Backup from "./Backup/Backup.ts"
import * as BackupError from "./Backup/BackupError.ts"
import * as Repo from "./Backup/Repo.ts"
import * as Check from "./Check.ts"
import * as Daemon from "./Daemon.ts"
import * as Extension from "./Extension.ts"
import * as FileError from "./FileError.ts"
import { Home } from "./Home.ts"
import * as Inspect from "./Inspect/Inspect.ts"
import * as InspectFiles from "./Inspect/InspectFiles.ts"
import * as Interactive from "./Interactive.ts"
import * as Job from "./Job/Job.ts"
import * as JobFiles from "./Job/JobFiles.ts"
import * as State from "./Job/State.ts"
import * as StateFile from "./Job/StateFile.ts"
import * as Trigger from "./Job/Trigger.ts"
import { Directory } from "./Paths.ts"
import * as Relay from "./Relay.ts"
import * as Resources from "./Resources.ts"
import * as Secrets from "./Secrets/Secrets.ts"
import * as SecretsFile from "./Secrets/SecretsFile.ts"
import * as Launchd from "./Service/Launchd.ts"
import * as Settings from "./Settings/Settings.ts"
import * as SettingsFile from "./Settings/SettingsFile.ts"
import * as CalibrationFiles from "./Signal/CalibrationFiles.ts"
import * as Thread from "./Thread/Thread.ts"
import * as Time from "./Time.ts"

const start = Command.make("start", {}, () => Daemon.start).pipe(
  Command.withDescription("Run due jobs until stopped")
)

const status = Command.make(
  "status",
  {},
  Effect.fn(function*() {
    const running = yield* Relay.status().pipe(Effect.option)

    yield* Option.match(running, {
      onNone: () => Console.log("eld is not running."),
      onSome: ({ pid, startedAt }) =>
        Console.log(`eld is running (pid ${pid}, since ${new Date(startedAt).toISOString()}).`)
    })
  })
).pipe(Command.withDescription("Show whether eld's daemon is running"))

class NotRespawned extends Schema.TaggedError<NotRespawned>()("NotRespawned", {
  pid: Relay.ProcessId
}) {
  override get message(): string {
    return `stopped eld (pid ${this.pid}), but nothing restarted it within 15 seconds; run \`eld install\` from the account's macOS login session if it isn't installed as a service`
  }
}

const restart = Command.make(
  "restart",
  {},
  Effect.fn(function*() {
    const outcome = yield* Relay.restart("15 seconds")

    yield* Relay.RestartOutcome.match(outcome, {
      Restarted: ({ previous, current }) => Console.log(`Restarted eld (pid ${previous.pid} -> ${current.pid}).`),
      Stopped: ({ previous }) => new NotRespawned({ pid: previous.pid })
    })
  })
).pipe(Command.withDescription("Restart eld's running daemon so it picks up new code or config"))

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

const listJobs = Effect.gen(function*() {
  const all = (yield* Daemon.runnable()).map(({ job }) => job)
  const state = yield* StateFile.read()
  const at = Time.EpochMillis.make(yield* Clock.currentTimeMillis)

  yield* Effect.forEach(all, (job) => Console.log(`${job.name}\t${when(job, state, at)}`))
})

const jobs = Command.make("jobs", {}, () => listJobs).pipe(
  Command.withDescription("List jobs and when each runs next")
)

const ProblemCount = Schema.Int.pipe(Schema.brand("ProblemCount"))

class Problems extends Schema.TaggedError<Problems>()("CheckProblems", { count: ProblemCount }) {
  override get message(): string {
    return `eld check found ${this.count} ${this.count === 1 ? "problem" : "problems"}`
  }
}

const problems = Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const home = yield* Home
  const settings = yield* SettingsFile.read().pipe(Effect.result)
  const results = yield* JobFiles.readAll()
  const loaded = results.flatMap((result) => Result.isSuccess(result) ? [result.success] : [])
  const unreadable = results.flatMap((result) => Result.isFailure(result) ? [result.failure] : [])

  if (Result.isFailure(settings)) return [settings.failure, ...unreadable]

  const absent = yield* Effect.filter(
    Settings.paths(settings.success, home.root),
    (path) => Effect.map(fs.exists(path).pipe(Effect.orElseSucceed(() => false)), (exists) => !exists)
  )

  const sessions = absent.length > 0 ? [] : yield* Effect.forEach(
    Record.keys(settings.success.sessions),
    (name) =>
      Result.match(Settings.resolveSession(settings.success, name), {
        onFailure: () => Effect.succeed([]),
        onSuccess: (session) =>
          Effect.map(
            Resources.problems(home.cwd, Settings.under(session, home.root)),
            (found) => found.map((each) => FileError.invalid(each.path, `${each.message} (in the session ${name})`))
          )
      })
  )

  return [
    ...Check.missing(home.settings, absent),
    ...Check.sessionExtends(home.settings, settings.success),
    ...Check.packageSessions(home.settings, settings.success),
    ...unreadable,
    ...Check.sessions(settings.success, loaded),
    ...sessions.flat()
  ]
})

const check = Command.make(
  "check",
  {},
  Effect.fn(function*() {
    const found = yield* problems

    if (found.length > 0) {
      yield* Effect.forEach(found, (problem) => Console.error(problem.message))

      return yield* new Problems({ count: ProblemCount.make(found.length) })
    }

    yield* listJobs
    yield* Console.log("eld.json and every job file check out.")

    const notices = yield* CalibrationFiles.notices()

    if (notices.length > 0) {
      yield* Console.log("\nCalibration budget:")
      yield* Effect.forEach(notices, (notice) => Console.log(`- ${notice}`))
    }
  })
).pipe(Command.withDescription("Check eld.json and the job files the way the service reads them"))

const inspect = Command.make(
  "inspect",
  {
    session: Argument.String("session").pipe(
      Argument.withSchema(Job.SessionName),
      Argument.withDescription("A session from eld.json (or `main`) to inspect in detail"),
      Argument.optional
    )
  },
  Effect.fn(function*({ session }) {
    const output = yield* Option.match(session, {
      onNone: () => Effect.map(InspectFiles.overview(agentDir()), Inspect.formatOverview),
      onSome: (name) => Effect.map(InspectFiles.session(name, agentDir()), Inspect.formatSession)
    })

    yield* Console.log(output)
  })
).pipe(Command.withDescription("Show what comes from eld's runtime vs. your local config"))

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
      Flag.withDescription("Who to send to; defaults to the channel's home"),
      Flag.optional
    ),
    text: Argument.String("text").pipe(Argument.withSchema(Thread.Text), Argument.withDescription("What to send"))
  },
  Effect.fn(function*({ to, text }) {
    yield* Relay.send(to, text, [])
  })
).pipe(Command.withDescription("Send a message through eld's channel package, with no model involved"))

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
  Command.withSubcommands([
    start,
    status,
    restart,
    run,
    jobs,
    check,
    inspect,
    install,
    uninstall,
    send,
    exportArchive,
    importArchive,
    backup,
    secret
  ])
)
