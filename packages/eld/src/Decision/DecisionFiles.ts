import { Clock, Effect, FileSystem, Path, Schema } from "effect"
import * as FileError from "../FileError.ts"
import { Home } from "../Home.ts"
import * as Signal from "../Signal/Signal.ts"
import * as SignalFiles from "../Signal/SignalFiles.ts"
import * as Time from "../Time.ts"
import * as Decision from "./Decision.ts"

const Line = Schema.fromJsonString(Decision.Entry)

const FILE = "decisions.jsonl"

const file = Effect.fn("DecisionFiles.file")(function*() {
  const path = yield* Path.Path
  const home = yield* Home

  return path.join(home.root, FILE)
})

const encode = (entries: ReadonlyArray<Decision.Entry>) =>
  Effect.forEach(entries, (entry) => Schema.encodeEffect(Line)(entry).pipe(Effect.orDie)).pipe(
    Effect.map((lines) => lines.map((line) => `${line}\n`).join(""))
  )

export const append = Effect.fn("DecisionFiles.append")(function*(entries: ReadonlyArray<Decision.Entry>) {
  const fs = yield* FileSystem.FileSystem
  const home = yield* Home
  const target = yield* file()

  if (entries.length === 0) return

  yield* fs.makeDirectory(home.root, { recursive: true }).pipe(
    Effect.andThen(fs.writeFileString(target, yield* encode(entries), { flag: "a" })),
    Effect.mapError(FileError.unwritable(target))
  )
})

const keyOf = (subject: Signal.Subject) => Signal.Key.make(subject)

export const record = Effect.fn("DecisionFiles.record")(function*(decisions: ReadonlyArray<Decision.Decided>) {
  yield* append(decisions)
  yield* Effect.forEach(decisions, (decided) =>
    Decision.Timer.match(Decision.timer(decided), {
      Set: ({ subject, at }) =>
        SignalFiles.emit({ kind: Decision.comeBack, key: keyOf(subject), subject, at }).pipe(Effect.asVoid),
      Clear: ({ subject }) => SignalFiles.cancel(Decision.comeBack, keyOf(subject))
    }), { discard: true })
})

export const all = Effect.fn("DecisionFiles.all")(function*() {
  const fs = yield* FileSystem.FileSystem
  const target = yield* file()

  if (!(yield* fs.exists(target).pipe(Effect.mapError(FileError.unreadable(target))))) return []

  const text = yield* fs.readFileString(target).pipe(Effect.mapError(FileError.unreadable(target)))

  return yield* Effect.forEach(
    text.split("\n").filter((line) => line !== ""),
    (line) => Schema.decodeEffect(Line)(line).pipe(Effect.orDie)
  )
})

export const prune = Effect.fn("DecisionFiles.prune")(function*() {
  const fs = yield* FileSystem.FileSystem
  const target = yield* file()
  const now = Time.EpochMillis.make(yield* Clock.currentTimeMillis)
  const entries = yield* all()
  const kept = Decision.prune(entries, now)

  if (kept.length === entries.length) return

  const staged = `${target}.tmp`

  yield* fs.writeFileString(staged, yield* encode(kept)).pipe(
    Effect.andThen(fs.rename(staged, target)),
    Effect.mapError(FileError.unwritable(target))
  )
})
