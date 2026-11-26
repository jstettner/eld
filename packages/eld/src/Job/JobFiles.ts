import { parseFrontmatter } from "@earendil-works/pi-coding-agent"
import { Effect, FileSystem, Path, Result } from "effect"
import { Home } from "../Home.ts"
import * as Job from "./Job.ts"

const read = Effect.fn("JobFiles.read")(function*(file: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* Home

  const text = yield* fs.readFileString(path.join(home.jobs, file)).pipe(
    Effect.mapError(() => new Job.FileError({ file, reason: "it can't be read" }))
  )

  const parsed = yield* Effect.try({
    try: () => parseFrontmatter(text),
    catch: () => new Job.FileError({ file, reason: "its frontmatter isn't YAML" })
  })

  return yield* Effect.fromResult(Job.fromFile(file, parsed.frontmatter, parsed.body))
})

const skip = (error: Job.FileError) =>
  Effect.logWarning("skipping a job file").pipe(
    Effect.annotateLogs({ file: error.file, reason: error.reason }),
    Effect.as([])
  )

export const load = Effect.fn("JobFiles.load")(function*() {
  const fs = yield* FileSystem.FileSystem
  const home = yield* Home

  if (!(yield* fs.exists(home.jobs))) return []

  const files = yield* fs.readDirectory(home.jobs).pipe(
    Effect.mapError(() => new Job.FileError({ file: home.jobs, reason: "the jobs directory can't be read" }))
  )

  const results = yield* Effect.forEach(
    files.filter((file) => file.endsWith(".md")).toSorted(),
    (file) => read(file).pipe(Effect.result)
  )

  const jobs = yield* Effect.forEach(
    results,
    (result) => Result.match(result, { onSuccess: (job) => Effect.succeed([job]), onFailure: skip })
  )

  return jobs.flat()
})
