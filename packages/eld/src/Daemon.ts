import {
  Array,
  Clock,
  DateTime,
  Duration,
  Effect,
  FiberMap,
  Latch,
  Option,
  Result,
  Schedule,
  type Scope,
  Semaphore
} from "effect"
import * as Backup from "./Backup/Backup.ts"
import * as Decision from "./Decision/Decision.ts"
import * as DecisionFiles from "./Decision/DecisionFiles.ts"
import * as Environment from "./Environment/Environment.ts"
import * as Job from "./Job/Job.ts"
import * as JobFiles from "./Job/JobFiles.ts"
import * as State from "./Job/State.ts"
import * as StateFile from "./Job/StateFile.ts"
import * as Trigger from "./Job/Trigger.ts"
import * as Listeners from "./Listeners.ts"
import { Pi } from "./Pi.ts"
import * as Relay from "./Relay.ts"
import * as Sensors from "./Sensors.ts"
import * as Settings from "./Settings/Settings.ts"
import * as SettingsFile from "./Settings/SettingsFile.ts"
import * as Calibration from "./Signal/Calibration.ts"
import * as CalibrationFiles from "./Signal/CalibrationFiles.ts"
import type * as Signal from "./Signal/Signal.ts"
import * as SignalFiles from "./Signal/SignalFiles.ts"
import * as Recent from "./Thread/Recent.ts"
import * as RecentFiles from "./Thread/RecentFiles.ts"
import * as Time from "./Time.ts"

interface Runnable {
  readonly job: Job.Job
  readonly session: Settings.Session
  readonly person: Settings.Person
}

const now = Clock.currentTimeMillis.pipe(Effect.map(Time.EpochMillis.make))

const run = Effect.fn("Daemon.run")(function*({ job, session, person }: Runnable) {
  const pi = yield* Pi

  yield* Effect.logInfo("job started")

  const [took] = yield* Effect.timed(pi.run(job, session, person))

  yield* Effect.logInfo("job finished").pipe(Effect.annotateLogs({ took: Duration.format(took) }))
}, (effect, { job }) =>
  effect.pipe(
    Effect.tapError((error) => Effect.logError("job failed").pipe(Effect.annotateLogs({ reason: error.message }))),
    Effect.annotateLogs({ job: job.name })
  ))

const resolveZone = (settings: Settings.Settings): DateTime.TimeZone =>
  Option.getOrElse(Option.flatMap(Settings.zoneOf(settings), DateTime.zoneMakeNamed), () => DateTime.zoneMakeLocal())

const woken = Effect.fn("Daemon.woken")(function*(
  settings: Settings.Settings,
  each: Runnable,
  taken: ReadonlyArray<Signal.Signal>
) {
  let prompt = each.job.prompt

  if (taken.length > 0) {
    const calibration = yield* CalibrationFiles.find(settings, taken)
    const decisions = yield* DecisionFiles.all()

    prompt = Calibration.prompt(prompt, taken, calibration, decisions)
  }

  if (Option.isNone(Job.continued(each.job))) {
    const until = yield* now
    const since = Time.EpochMillis.make(until - Recent.WINDOW * 60_000)

    const exclude = [
      ...Settings.groupSessions(settings),
      ...(each.job.session === undefined ? [] : [each.job.session])
    ]

    const turns = yield* RecentFiles.read({ since, until, exclude })

    prompt = Recent.appendToPrompt(prompt, Recent.format(turns, resolveZone(settings)))
  }

  return prompt === each.job.prompt ? each : { ...each, job: { ...each.job, prompt } }
})

const closeUnrecorded = Effect.fn("Daemon.closeUnrecorded")(function*(
  job: Job.Job,
  taken: ReadonlyArray<Signal.Signal>,
  since: Time.EpochMillis
) {
  const left = Decision.unrecorded(taken, yield* DecisionFiles.all(), since)

  if (left.length === 0) return

  const at = yield* now

  yield* Effect.logWarning("subjects without a decision").pipe(Effect.annotateLogs({ count: left.length }))
  yield* DecisionFiles.record(left.map((subject) =>
    Decision.Entry.cases.Decided.make({
      subject,
      at,
      disposition: Decision.Disposition.cases.Silent.make({}),
      by: Environment.Run.cases.Job.make({ job: job.name })
    })
  ))
}, (effect, job) =>
  effect.pipe(
    Effect.catch((error) =>
      Effect.logError("couldn't record subjects without a decision").pipe(
        Effect.annotateLogs({ job: job.name, reason: error.message })
      )
    )
  ))

const record = (writing: Semaphore.Semaphore, job: Job.Job, finished: State.Outcome) =>
  writing.withPermits(1)(
    StateFile.read().pipe(Effect.flatMap((state) => StateFile.write(State.settle(state, [finished]))))
  ).pipe(
    Effect.catch((error) =>
      Effect.logError("couldn't record a finished run").pipe(
        Effect.annotateLogs({ job: job.name, reason: error.message })
      )
    )
  )

const settled = Effect.fn("Daemon.settled")(function*(
  writing: Semaphore.Semaphore,
  each: Runnable,
  taken: ReadonlyArray<Signal.Signal>,
  given: ReadonlyArray<Signal.Signal>
) {
  const since = yield* now

  const finished = yield* run(each).pipe(
    Effect.as(State.Outcome.cases.Succeeded.make({ job: each.job.name, taken })),
    Effect.catchTag(
      "RunError",
      () => Effect.map(now, (at) => State.Outcome.cases.Failed.make({ job: each.job.name, at }))
    )
  )

  yield* record(writing, each.job, finished)

  if (State.Outcome.guards.Succeeded(finished)) yield* closeUnrecorded(each.job, given, since)
})

const alreadyDecided = (writing: Semaphore.Semaphore, job: Job.Job, taken: ReadonlyArray<Signal.Signal>) =>
  Effect.logInfo("signals already decided").pipe(
    Effect.annotateLogs({ job: job.name, count: taken.length }),
    Effect.andThen(record(writing, job, State.Outcome.cases.Succeeded.make({ job: job.name, taken })))
  )

const logDropped = (dropped: ReadonlyArray<Signal.Signal>) =>
  dropped.length === 0 ? Effect.void : Effect.logInfo("signals no job wanted").pipe(
    Effect.annotateLogs({ kinds: Array.dedupe(dropped.map((signal) => signal.kind)).join(", ") })
  )

const skip = (job: Job.Job, reason: string) =>
  Effect.logWarning("skipping a job").pipe(Effect.annotateLogs({ job: job.name, reason }), Effect.as([]))

export const runnable = Effect.fn("Daemon.runnable")(function*() {
  const loaded = yield* JobFiles.load()
  const settings = yield* SettingsFile.read()
  const person = Settings.personOf(settings)
  const jobs = loaded.map((job) => ({ ...job, trigger: Trigger.inZone(job.trigger, Settings.zoneOf(settings)) }))

  const each = yield* Effect.forEach(jobs, (job) =>
    Result.match(Settings.sessionFor(settings, job), {
      onSuccess: (session) => Effect.succeed([{ job, session, person }]),
      onFailure: (reason) => skip(job, reason)
    }))

  return each.flat()
})

const BACKUP = "backup"

const backUpIfDue = Effect.fn("Daemon.backUpIfDue")(function*(
  running: FiberMap.FiberMap<string>,
  at: Time.EpochMillis
) {
  const settings = yield* SettingsFile.read()
  const busy = Array.fromIterable(running).some(([key]) => key === BACKUP)

  if (settings.backup === undefined || busy) return

  if (Trigger.Plan.guards.Run(Backup.plan(settings.backup, yield* Backup.last(), at))) {
    yield* FiberMap.run(
      running,
      BACKUP,
      Backup.run().pipe(
        Effect.tap(() => Effect.logInfo("backed up")),
        Effect.catch((error) => Effect.logError("backup failed").pipe(Effect.annotateLogs({ reason: error.message })))
      )
    )
  }
})

export interface Runs {
  readonly running: FiberMap.FiberMap<string>
  readonly writing: Semaphore.Semaphore
}

export const runs: Effect.Effect<Runs, never, Scope.Scope> = Effect.all({
  running: FiberMap.make<string>(),
  writing: Semaphore.make(1)
})

const due = Effect.fn("Daemon.due")(function*(
  running: FiberMap.FiberMap<string>,
  jobs: ReadonlyArray<Job.Job>,
  at: Time.EpochMillis
) {
  const busy = new Set(Array.fromIterable(running).map(([key]) => key))
  const known = State.seen(yield* StateFile.read(), jobs, at)
  const delivery = State.deliver(known, jobs, yield* SignalFiles.all(), at)
  const started = State.due(delivery.state, jobs, busy, at)

  yield* StateFile.write(State.ran(delivery.state, started, at))
  yield* DecisionFiles.append(Decision.arrivals(delivery.handled))
  yield* SignalFiles.remove(delivery.handled)

  return { delivery, started }
})

export const tick = Effect.fn("Daemon.tick")(function*({ running, writing }: Runs) {
  const all = yield* runnable()
  const settings = yield* SettingsFile.read()
  const jobs = all.map(({ job }) => job)
  const at = yield* now
  const { delivery, started } = yield* writing.withPermits(1)(due(running, jobs, at))

  yield* logDropped(delivery.dropped)

  yield* Effect.forEach(
    all.filter(({ job }) => started.includes(job)),
    (each) => {
      const taken = State.waiting(delivery.state, each.job)

      return Effect.flatMap(DecisionFiles.all(), (entries) => {
        const given = Decision.undecided(taken, entries)

        return taken.length > 0 && given.length === 0
          ? alreadyDecided(writing, each.job, taken)
          : Effect.flatMap(
            woken(settings, each, given),
            (prompted) => FiberMap.run(running, Job.sessionKey(each.job), settled(writing, prompted, taken, given))
          )
      })
    }
  )
  yield* backUpIfDue(running, at)
})

export const start = Effect.gen(function*() {
  const shutdown = yield* Latch.make(false)

  yield* Relay.serve(Effect.logInfo("eld restarting").pipe(Effect.andThen(shutdown.open))).pipe(
    Effect.catchReason(
      "RelayError",
      "NotServed",
      (reason) => Effect.logError("relay didn't start").pipe(Effect.annotateLogs({ reason: reason.message }))
    )
  )

  const each = yield* runs

  yield* Effect.logInfo("eld started")

  yield* DecisionFiles.prune().pipe(
    Effect.catch((error) =>
      Effect.logError("couldn't prune old decisions").pipe(Effect.annotateLogs({ reason: error.message }))
    )
  )

  yield* SettingsFile.read().pipe(
    Effect.flatMap((settings) => Effect.andThen(Listeners.start(settings), Sensors.start(settings))),
    Effect.catch((error) =>
      Effect.logError("listeners and sensors didn't start").pipe(Effect.annotateLogs({ reason: error.message }))
    )
  )

  yield* tick(each).pipe(
    Effect.catch((error) => Effect.logError("tick failed").pipe(Effect.annotateLogs({ reason: error.message }))),
    Effect.repeat(Schedule.spaced("30 seconds")),
    Effect.raceFirst(shutdown.await)
  )
}).pipe(Effect.scoped)

export const runNow = Effect.fn("Daemon.runNow")(function*(each: Runnable) {
  yield* StateFile.write(State.ran(yield* StateFile.read(), [each.job], yield* now))
  yield* run(each).pipe(Effect.ignore)
})
