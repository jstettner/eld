import { Clock, Duration, Effect, FiberMap, type Option, Result, Schedule } from "effect"
import * as Backup from "./Backup/Backup.ts"
import * as Job from "./Job/Job.ts"
import * as JobFiles from "./Job/JobFiles.ts"
import * as State from "./Job/State.ts"
import * as StateFile from "./Job/StateFile.ts"
import * as Trigger from "./Job/Trigger.ts"
import * as Listeners from "./Listeners.ts"
import { Pi } from "./Pi.ts"
import * as Relay from "./Relay.ts"
import * as Settings from "./Settings/Settings.ts"
import * as SettingsFile from "./Settings/SettingsFile.ts"
import * as Time from "./Time.ts"

interface Runnable {
  readonly job: Job.Job
  readonly session: Settings.Session
  readonly zone: Option.Option<Trigger.Zone>
}

const now = Clock.currentTimeMillis.pipe(Effect.map(Time.EpochMillis.make))

const run = Effect.fn("Daemon.run")(function*({ job, session, zone }: Runnable) {
  const pi = yield* Pi

  yield* Effect.logInfo("job started")

  const [took] = yield* Effect.timed(pi.run(job, session, zone))

  yield* Effect.logInfo("job finished").pipe(Effect.annotateLogs({ took: Duration.format(took) }))
}, (effect, { job }) =>
  effect.pipe(
    Effect.catchTag("RunError", (error) =>
      Effect.logError("job failed").pipe(Effect.annotateLogs({ reason: error.message }))),
    Effect.annotateLogs({ job: job.name })
  ))

const skip = (job: Job.Job, reason: string) =>
  Effect.logWarning("skipping a job").pipe(Effect.annotateLogs({ job: job.name, reason }), Effect.as([]))

export const runnable = Effect.fn("Daemon.runnable")(function*() {
  const loaded = yield* JobFiles.load()
  const settings = yield* SettingsFile.read()
  const zone = Settings.zoneOf(settings)
  const jobs = loaded.map((job) => ({ ...job, trigger: Trigger.inZone(job.trigger, zone) }))

  const each = yield* Effect.forEach(jobs, (job) =>
    Result.match(Settings.sessionFor(settings, job), {
      onSuccess: (session) => Effect.succeed([{ job, session, zone }]),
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
  const busy = Array.from(running, ([key]) => key).includes(BACKUP)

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

export const tick = Effect.fn("Daemon.tick")(function*(running: FiberMap.FiberMap<string>) {
  const all = yield* runnable()
  const jobs = all.map(({ job }) => job)
  const at = yield* now
  const state = State.seen(yield* StateFile.read(), jobs, at)
  const started = State.due(state, jobs, new Set(Array.from(running, ([key]) => key)), at)

  yield* Effect.forEach(
    all.filter(({ job }) => started.includes(job)),
    (each) => FiberMap.run(running, Job.sessionKey(each.job), run(each))
  )
  yield* StateFile.write(State.ran(state, started, at))
  yield* backUpIfDue(running, at)
})

export const start = Effect.gen(function*() {
  const running = yield* FiberMap.make<string>()

  yield* Effect.logInfo("eld started")

  yield* Relay.serve().pipe(
    Effect.catch((error) => Effect.logError("relay didn't start").pipe(Effect.annotateLogs({ reason: error.message })))
  )

  yield* SettingsFile.read().pipe(
    Effect.flatMap(Listeners.start),
    Effect.catch((error) =>
      Effect.logError("listeners didn't start").pipe(Effect.annotateLogs({ reason: error.message }))
    )
  )

  yield* tick(running).pipe(
    Effect.catch((error) => Effect.logError("tick failed").pipe(Effect.annotateLogs({ reason: error.message }))),
    Effect.repeat(Schedule.spaced("30 seconds"))
  )
}).pipe(Effect.scoped)

export const runNow = Effect.fn("Daemon.runNow")(function*(each: Runnable) {
  yield* StateFile.write(State.ran(yield* StateFile.read(), [each.job], yield* now))
  yield* run(each)
})
