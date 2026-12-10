import { Option, Record, Result } from "effect"
import type * as Extension from "./Extension.ts"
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

const missingSession = (
  file: File,
  settings: Settings.Settings,
  pkg: Extension.Name,
  field: "session" | "groupSession",
  name: Job.SessionName
): ReadonlyArray<FileError.FileError> =>
  Option.isSome(Settings.named(settings, name))
    ? []
    : [FileError.invalid(file, `package ${pkg} ${field} refers to session ${name}, which eld.json doesn't define`)]

export const packageSessions = (
  file: File,
  settings: Settings.Settings
): ReadonlyArray<FileError.FileError> =>
  Record.toEntries(settings.packages).flatMap(([name, pkg]) => [
    ...(pkg.session === undefined ? [] : missingSession(file, settings, name, "session", pkg.session)),
    ...(pkg.groupSession === undefined ? [] : missingSession(file, settings, name, "groupSession", pkg.groupSession))
  ])

export const missing = (file: string, paths: ReadonlyArray<string>): ReadonlyArray<FileError.FileError> =>
  paths.map((path) => FileError.invalid(file, `lists ${path}, which doesn't exist`))
