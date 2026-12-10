import { Effect, FileSystem, Option, Path } from "effect"
import * as FileError from "../FileError.ts"
import { Home } from "../Home.ts"
import * as Declaration from "../Package/Declaration.ts"
import { File } from "../Paths.ts"
import * as Settings from "../Settings/Settings.ts"
import * as Skill from "../Skill.ts"
import * as Calibration from "./Calibration.ts"
import type * as Kind from "./Kind.ts"
import type * as Signal from "./Signal.ts"

const noteAt = Effect.fn("CalibrationFiles.noteAt")(function*(file: File) {
  const fs = yield* FileSystem.FileSystem
  const text = yield* fs.readFileString(file).pipe(Effect.option)

  return Option.match(text, {
    onNone: () => ({ file, written: Calibration.Written.make(false) }),
    onSome: (content) => ({
      file,
      written: Calibration.Written.make(true),
      chars: Calibration.Chars.make(content.length)
    })
  })
})

export const forKinds = Effect.fn("CalibrationFiles.forKinds")(function*(
  settings: Settings.Settings,
  kinds: ReadonlyArray<Kind.Kind>
) {
  const home = yield* Home
  const guides = yield* Declaration.guides([Skill.directory, ...Settings.paths(settings, home.root)])

  const entries = yield* Effect.forEach(
    kinds,
    (kind) =>
      Effect.map(noteAt(Calibration.notesOf(home.calibration, kind)), (notes): Calibration.Entry => ({
        kind,
        guide: Option.getOrUndefined(Calibration.guideOf(guides, kind)),
        notes
      }))
  )

  const calibration: Calibration.Calibration = {
    general: yield* noteAt(Calibration.general(home.calibration)),
    kinds: entries
  }

  return calibration
})

export const find = Effect.fn("CalibrationFiles.find")(function*(
  settings: Settings.Settings,
  signals: ReadonlyArray<Signal.Signal>
) {
  return yield* forKinds(settings, Calibration.kinds(signals))
})

export const list = Effect.fn("CalibrationFiles.list")(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* Home

  if (!(yield* fs.exists(home.calibration).pipe(Effect.orElseSucceed(() => false)))) return []

  const entries = yield* fs.readDirectory(home.calibration, { recursive: true }).pipe(
    Effect.mapError(FileError.unreadable(home.calibration))
  )

  return entries
    .filter((entry) => entry.endsWith(".md"))
    .toSorted()
    .map((entry) => File.make(path.join(home.calibration, entry)))
})

export const notices = Effect.fn("CalibrationFiles.notices")(function*() {
  const fs = yield* FileSystem.FileSystem
  const home = yield* Home
  const files = yield* list().pipe(Effect.orElseSucceed((): ReadonlyArray<File> => []))

  const checked = yield* Effect.forEach(files, (file) =>
    fs.readFileString(file).pipe(
      Effect.map((text) => Option.toArray(Calibration.audit(file, Calibration.NoteText.make(text), home.calibration))),
      Effect.orElseSucceed((): ReadonlyArray<Calibration.Notice> => [])
    ))

  return checked.flat()
})
