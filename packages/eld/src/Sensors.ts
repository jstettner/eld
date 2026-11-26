import { Effect, FileSystem, Path, Schedule, Schema } from "effect"
import * as Extension from "./Extension.ts"
import * as FileError from "./FileError.ts"
import { Home } from "./Home.ts"
import * as Listeners from "./Listeners.ts"
import { Directory } from "./Paths.ts"
import type * as Settings from "./Settings/Settings.ts"

const SensorModule = Schema.Struct({ default: Schema.declare(Extension.isSensor) })

const decodeModule = Schema.decodeUnknownEffect(SensorModule)

export const load = Effect.fn("Sensors.load")(function*(sensor: Settings.Sensor) {
  const { module, loaded } = yield* Listeners.imported(sensor.module)

  return yield* decodeModule(loaded).pipe(
    Effect.map((each) => each.default),
    Effect.mapError(() => Listeners.notAnExtension(module))
  )
})

const run = Effect.fn("Sensors.run")(function*(entry: Settings.Sensor) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* Home
  const sensor = yield* load(entry)
  const storage = Directory.make(path.join(home.root, "sensors", sensor.name))

  yield* fs.makeDirectory(storage, { recursive: true }).pipe(Effect.mapError(FileError.unwritable(storage)))
  yield* Effect.logInfo("sensor started").pipe(Effect.annotateLogs({ sensor: sensor.name }))
  yield* sensor.run(entry.config, { storage, emit: yield* Extension.emitter(sensor.name) })
})

export const start = Effect.fn("Sensors.start")(function*(settings: Settings.Settings) {
  yield* Effect.forEach(settings.sensors, (sensor) =>
    run(sensor).pipe(
      Effect.tapError((error) =>
        Effect.logError("sensor failed").pipe(Effect.annotateLogs({ module: sensor.module, reason: error.message }))
      ),
      Effect.retry(Schedule.min([Schedule.exponential("1 second"), Schedule.spaced("5 minutes")])),
      Effect.forkScoped
    ))
})
