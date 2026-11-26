import { Clock, Console, Effect, Option } from "effect"
import { Argument, Command, Flag } from "effect/cli"
import * as Daemon from "./Daemon.ts"
import * as Extension from "./Extension.ts"
import * as Interactive from "./Interactive.ts"
import * as Job from "./Job/Job.ts"
import * as State from "./Job/State.ts"
import * as StateFile from "./Job/StateFile.ts"
import * as Trigger from "./Job/Trigger.ts"
import * as Listeners from "./Listeners.ts"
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

export const eld = Command.make("eld", {}, () => Interactive.open()).pipe(
  Command.withDescription("Opens your main session; its subcommands keep pi agents running unattended"),
  Command.withSubcommands([start, run, jobs, install, uninstall, send])
)
