import { Option, Result } from "effect"
import * as FileError from "./FileError.ts"
import type * as Job from "./Job/Job.ts"
import type { File } from "./Paths.ts"
import * as Settings from "./Settings/Settings.ts"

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
  module: Settings.ResourcePath,
  field: "session" | "groupSession",
  name: Job.SessionName
): ReadonlyArray<FileError.FileError> =>
  Option.isSome(Settings.named(settings, name))
    ? []
    : [FileError.invalid(file, `listener ${module} ${field} refers to session ${name}, which eld.json doesn't define`)]

export const listenerSessions = (
  file: File,
  settings: Settings.Settings
): ReadonlyArray<FileError.FileError> =>
  settings.listeners.flatMap((listener) => [
    ...missingSession(file, settings, listener.module, "session", listener.session),
    ...(listener.groupSession === undefined
      ? []
      : missingSession(file, settings, listener.module, "groupSession", listener.groupSession))
  ])

export const missing = (file: string, paths: ReadonlyArray<string>): ReadonlyArray<FileError.FileError> =>
  paths.map((path) => FileError.invalid(file, `lists ${path}, which doesn't exist`))
