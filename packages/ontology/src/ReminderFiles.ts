import { Clock, Effect, FileSystem, Option, Path, Schema } from "effect"
import { Time } from "eld"
import * as FileError from "eld/FileError"
import { Home } from "eld/Home"
import * as Kind from "eld/Signal/Kind"
import * as Signal from "eld/Signal/Signal"
import * as SignalFiles from "eld/Signal/SignalFiles"
import * as Overview from "./Overview.ts"
import * as Reminder from "./Reminder.ts"
import { vaultOf } from "./Vault.ts"

export const remind = Kind.Kind.make("ontology/remind")

const TASKS = "tasks"

const EmittedJson = Schema.fromJsonString(Reminder.Emitted)

const emittedFile = Effect.gen(function*() {
  const path = yield* Path.Path
  const home = yield* Home

  return path.join(home.root, "ontology", "reminders.json")
})

const readEmitted = Effect.fn("ReminderFiles.readEmitted")(function*() {
  const fs = yield* FileSystem.FileSystem
  const file = yield* emittedFile

  if (!(yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false)))) return Option.none<Reminder.Emitted>()

  const text = yield* fs.readFileString(file).pipe(Effect.mapError(FileError.unreadable(file)))

  return Option.some(yield* Schema.decodeEffect(EmittedJson)(text).pipe(Effect.orDie))
})

const writeEmitted = Effect.fn("ReminderFiles.writeEmitted")(function*(emitted: Reminder.Emitted) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = yield* emittedFile
  const staged = `${file}.tmp`

  yield* fs.makeDirectory(path.dirname(file), { recursive: true }).pipe(Effect.mapError(FileError.unwritable(file)))
  yield* fs.writeFileString(staged, yield* Schema.encodeEffect(EmittedJson)(emitted).pipe(Effect.orDie)).pipe(
    Effect.andThen(fs.rename(staged, file)),
    Effect.mapError(FileError.unwritable(file))
  )
})

const tasks = Effect.fn("ReminderFiles.tasks")(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const vault = yield* vaultOf
  const directory = path.join(vault, TASKS)

  if (!(yield* fs.exists(directory).pipe(Effect.orElseSucceed(() => false)))) return []

  const files = yield* fs.readDirectory(directory).pipe(Effect.mapError(FileError.unreadable(directory)))

  return yield* Effect.forEach(
    files.filter((file) => file.endsWith(".md")).toSorted(),
    (file) =>
      fs.readFileString(path.join(directory, file)).pipe(
        Effect.map((text): Overview.Note => ({
          path: Overview.NotePath.make(`${TASKS}/${file}`),
          text: Overview.NoteText.make(text)
        })),
        Effect.mapError(FileError.unreadable(file))
      )
  )
})

export const sync = Effect.fn("ReminderFiles.sync")(function*() {
  const now = Time.EpochMillis.make(yield* Clock.currentTimeMillis)
  const reminders = (yield* tasks()).flatMap((note) => Option.toArray(Reminder.parse(note)))
  const plan = Reminder.sync(yield* readEmitted(), reminders, now)

  yield* Effect.forEach(
    plan.emit,
    (each) =>
      SignalFiles.emit({
        kind: remind,
        key: Signal.Key.make(each.path),
        subject: Signal.Subject.make(`vault:${each.path}`),
        at: each.at,
        data: { path: each.path }
      })
  )
  yield* Effect.forEach(plan.cancel, (path) => SignalFiles.cancel(remind, Signal.Key.make(path)))
  yield* writeEmitted(plan.emitted)
})
