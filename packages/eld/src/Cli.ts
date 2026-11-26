import { getAgentDir } from "@earendil-works/pi-coding-agent"
import { Clock, Console, Effect, FileSystem, Option } from "effect"
import { Argument, Command, Flag } from "effect/cli"
import { ChildProcess } from "effect/process"
import * as Archive from "./Backup/Archive.ts"
import * as BackupError from "./Backup/BackupError.ts"
import * as Operator from "./Backup/Operator.ts"
import * as Repo from "./Backup/Repo.ts"
import { Account, Remote } from "./Backup/Setup.ts"
import * as Daemon from "./Daemon.ts"
import * as Extension from "./Extension.ts"
import * as Interactive from "./Interactive.ts"
import * as Job from "./Job/Job.ts"
import * as State from "./Job/State.ts"
import * as StateFile from "./Job/StateFile.ts"
import * as Trigger from "./Job/Trigger.ts"
import * as Listeners from "./Listeners.ts"
import { Directory } from "./Paths.ts"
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

const when = (plan: Trigger.Plan): string =>
  Trigger.Plan.match(plan, { Run: () => "due", Wait: ({ until }) => new Date(until).toISOString() })

const jobs = Command.make(
  "jobs",
  {},
  Effect.fn(function*() {
    const all = (yield* Daemon.runnable()).map(({ job }) => job)
    const state = yield* StateFile.read()
    const at = Time.EpochMillis.make(yield* Clock.currentTimeMillis)

    yield* Effect.forEach(all, (job) => Console.log(`${job.name}\t${when(State.plan(state, job, at))}`))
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
    yield* Listeners.send(to, text)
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

const accountFlag = Flag.String("account").pipe(
  Flag.withSchema(Account),
  Flag.withDescription("The account eld runs in, whose data is backed up")
)

const enable = Command.make(
  "enable",
  {
    account: accountFlag,
    to: Flag.String("to").pipe(
      Flag.withSchema(Remote),
      Flag.withDescription("A git remote to push backups to; keep it private")
    ),
    every: Flag.Int("every").pipe(
      Flag.withSchema(Time.Minutes),
      Flag.withDefault(Time.Minutes.make(240)),
      Flag.withDescription("Minutes between backups")
    )
  },
  Effect.fn(function*({ account, to, every }) {
    const { agent, repo, log } = yield* Operator.enable({ account, remote: to, every })

    yield* Console.log(
      `Backing up ${account} to ${to} every ${every} minutes, starting now. The clone is ${repo}, the agent ${agent}, the log ${log}. eld can't tell whether the remote is private: check that it is.`
    )
  })
).pipe(Command.withDescription("Run as the operator: back up an eld account to a git remote on a schedule"))

const backupRun = Command.make(
  "run",
  { account: accountFlag },
  Effect.fn(function*({ account }) {
    const outcome = yield* Operator.run(account)

    yield* Console.log(
      Repo.Outcome.match(outcome, {
        Unchanged: () => "Nothing changed since the last backup.",
        Committed: () => "Backed up."
      })
    )
  })
).pipe(Command.withDescription("Run as the operator: back up an eld account now"))

const backupStatus = Command.make(
  "status",
  { account: accountFlag },
  Effect.fn(function*({ account }) {
    const { setup, last, scheduled, repo, log } = yield* Operator.status(account)

    yield* Console.log(
      [
        `to: ${setup.remote}`,
        `every: ${setup.every} minutes (${scheduled ? "scheduled" : "not scheduled"})`,
        `last: ${Operator.lastSummary(last)}`,
        `clone: ${repo}`,
        `log: ${log}`
      ].join("\n")
    )
  })
).pipe(Command.withDescription("Run as the operator: show where an account is backed up and how the last run went"))

const backupDisable = Command.make(
  "disable",
  { account: accountFlag },
  Effect.fn(function*({ account }) {
    yield* Console.log(
      `Stopped backing up ${account}; removed ${yield* Operator.disable(account)}. The clone and the remote are kept.`
    )
  })
).pipe(Command.withDescription("Run as the operator: stop an account's scheduled backups"))

const backup = Command.make("backup").pipe(
  Command.withDescription("Back up an eld account from outside it, as the operator"),
  Command.withSubcommands([enable, backupRun, backupStatus, backupDisable])
)

export const eld = Command.make("eld", {}, () => Interactive.open()).pipe(
  Command.withDescription("Opens your main session; its subcommands keep pi agents running unattended"),
  Command.withSubcommands([start, run, jobs, install, uninstall, send, exportArchive, importArchive, backup])
)
