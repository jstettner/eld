import { parseFrontmatter } from "@earendil-works/pi-coding-agent"
import { Effect, FileSystem, Path, Result } from "effect"
import * as FileError from "../FileError.ts"
import { Home } from "../Home.ts"
import * as Job from "./Job.ts"

const read = Effect.fn("JobFiles.read")(function*(file: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* Home

  const text = yield* fs.readFileString(path.join(home.jobs, file)).pipe(Effect.mapError(FileError.unreadable(file)))

  const parsed = yield* Effect.try({
    try: () => parseFrontmatter(text),
    catch: () => FileError.invalid(file, "its frontmatter isn't YAML")
  })

  return yield* Effect.fromResult(Job.fromFile(file, parsed.frontmatter, parsed.body))
})

const skip = (error: FileError.FileError) =>
  Effect.logWarning("skipping a job file").pipe(
    Effect.annotateLogs({ file: error.file, reason: error.reason.message }),
    Effect.as([])
  )

export const readAll = Effect.fn("JobFiles.readAll")(function*() {
  const fs = yield* FileSystem.FileSystem
  const home = yield* Home

  if (!(yield* fs.exists(home.jobs))) return []

  const files = yield* fs.readDirectory(home.jobs).pipe(Effect.mapError(FileError.unreadable(home.jobs)))

  return yield* Effect.forEach(
    files.filter((file) => file.endsWith(".md")).toSorted(),
    (file) => read(file).pipe(Effect.result)
  )
})

export const load = Effect.fn("JobFiles.load")(function*() {
  const results = yield* readAll()

  const jobs = yield* Effect.forEach(
    results,
    (result) => Result.match(result, { onSuccess: (job) => Effect.succeed([job]), onFailure: skip })
  )

  return jobs.flat()
})
