import { Effect, FileSystem, Option } from "effect"
import { Home } from "../Home.ts"
import * as Declaration from "../Package/Declaration.ts"
import type { File } from "../Paths.ts"
import * as Settings from "../Settings/Settings.ts"
import * as Skill from "../Skill.ts"
import * as Calibration from "./Calibration.ts"
import type * as Signal from "./Signal.ts"

const noteAt = Effect.fn("CalibrationFiles.noteAt")(function*(file: File) {
  const fs = yield* FileSystem.FileSystem
  const written = yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false))

  return { file, written: Calibration.Written.make(written) }
})

export const find = Effect.fn("CalibrationFiles.find")(function*(
  settings: Settings.Settings,
  signals: ReadonlyArray<Signal.Signal>
) {
  const home = yield* Home
  const guides = yield* Declaration.guides([Skill.directory, ...Settings.paths(settings, home.root)])

  const kinds = yield* Effect.forEach(
    Calibration.kinds(signals),
    (kind) =>
      Effect.map(noteAt(Calibration.notesOf(home.calibration, kind)), (notes): Calibration.Entry => ({
        kind,
        guide: Option.getOrUndefined(Calibration.guideOf(guides, kind)),
        notes
      }))
  )

  const calibration: Calibration.Calibration = { general: yield* noteAt(Calibration.general(home.calibration)), kinds }

  return calibration
})
