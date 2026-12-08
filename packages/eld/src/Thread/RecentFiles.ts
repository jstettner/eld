import { Effect, FileSystem, Option, Path, Schema } from "effect"
import { Home } from "../Home.ts"
import * as Job from "../Job/Job.ts"
import { Directory } from "../Paths.ts"
import type * as Time from "../Time.ts"
import * as Recent from "./Recent.ts"

const IGNORED = new Set(["notes.jsonl", "compacted.json"])

const decodeSessionName = Schema.decodeUnknownOption(Job.SessionName)

const readSession = Effect.fn("RecentFiles.readSession")(function*(
  session: Job.SessionName,
  folder: Directory,
  since: Time.EpochMillis,
  until: Time.EpochMillis
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const entries = yield* fs.readDirectory(folder, { recursive: true }).pipe(Effect.orElseSucceed(() => []))

  const files = entries.filter((entry) =>
    entry.endsWith(".jsonl")
    && !IGNORED.has(path.basename(entry))
    && !entry.split(path.sep).includes("previous")
  )

  const extracted = yield* Effect.forEach(files, (relative) => {
    const file = path.join(folder, relative)

    return fs.stat(file).pipe(
      Effect.flatMap((info) => {
        if (info.type !== "File") return Effect.succeed<ReadonlyArray<Recent.Turn>>([])

        const modified = Option.getOrElse(Option.map(info.mtime, (date) => date.getTime()), () => 0)

        if (modified < since) return Effect.succeed<ReadonlyArray<Recent.Turn>>([])

        return fs.readFileString(file).pipe(
          Effect.map((text) => Recent.extract(session, text.split("\n"), since, until))
        )
      }),
      Effect.orElseSucceed((): ReadonlyArray<Recent.Turn> => [])
    )
  })

  return extracted.flat()
})

export const read = Effect.fn("RecentFiles.read")(function*(options: {
  readonly since: Time.EpochMillis
  readonly until: Time.EpochMillis
  readonly exclude: ReadonlyArray<Job.SessionName>
}) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* Home

  if (!(yield* fs.exists(home.sessions).pipe(Effect.orElseSucceed(() => false)))) return []

  const names = yield* fs.readDirectory(home.sessions).pipe(Effect.orElseSucceed(() => []))
  const excluded = new Set<string>(options.exclude)

  const turns = yield* Effect.forEach(
    names.filter((name) => !excluded.has(name)),
    (name) => {
      const session = decodeSessionName(name)

      if (Option.isNone(session)) return Effect.succeed<ReadonlyArray<Recent.Turn>>([])

      const folder = Directory.make(path.join(home.sessions, name))

      return fs.stat(folder).pipe(
        Effect.flatMap((info) =>
          info.type === "Directory"
            ? readSession(session.value, folder, options.since, options.until)
            : Effect.succeed<ReadonlyArray<Recent.Turn>>([])
        ),
        Effect.orElseSucceed((): ReadonlyArray<Recent.Turn> => [])
      )
    }
  )

  return Recent.select(turns.flat())
})
