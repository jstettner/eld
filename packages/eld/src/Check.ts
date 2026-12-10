import { Record, Result } from "effect"
import * as FileError from "./FileError.ts"
import type * as Job from "./Job/Job.ts"
import type { File } from "./Paths.ts"
import * as Settings from "./Settings/Settings.ts"

export const sessionExtends = (
  file: File,
  settings: Settings.Settings
): ReadonlyArray<FileError.FileError> =>
  Record.keys(settings.sessions).flatMap((name) =>
    Result.match(Settings.resolveSession(settings, name), {
      onSuccess: () => [],
      onFailure: (reason) => [FileError.invalid(file, reason)]
    })
  )

export const sessions = (
  settings: Settings.Settings,
  jobs: ReadonlyArray<Job.Job>
): ReadonlyArray<FileError.FileError> =>
  jobs.flatMap((job) =>
    Result.match(Settings.sessionFor(settings, job), {
      onSuccess: () => [],
      onFailure: (reason) => [FileError.invalid(`${job.name}.md`, reason)]
    })
  )

export const missing = (file: string, paths: ReadonlyArray<string>): ReadonlyArray<FileError.FileError> =>
  paths.map((path) => FileError.invalid(file, `lists ${path}, which doesn't exist`))
