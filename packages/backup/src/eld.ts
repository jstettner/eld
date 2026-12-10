import { Clock, Effect, Schedule } from "effect"
import { Extension, Time, Trigger } from "eld"
import * as Backup from "./Backup.ts"
import * as Config from "./Config.ts"

export default Extension.sensor({
  name: "backup",
  config: Config.Config,
  run: (config) =>
    Effect.gen(function*() {
      const at = Time.EpochMillis.make(yield* Clock.currentTimeMillis)

      if (Trigger.Plan.guards.Run(Backup.plan(config, yield* Backup.last(), at))) {
        yield* Backup.runConfig(config).pipe(
          Effect.tap(() => Effect.logInfo("backed up")),
          Effect.catch((error) => Effect.logError("backup failed").pipe(Effect.annotateLogs({ reason: error.message })))
        )
      }
    }).pipe(Effect.repeat(Schedule.spaced("1 minute")), Effect.asVoid)
})
