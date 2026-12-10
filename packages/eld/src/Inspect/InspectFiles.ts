import { Effect, FileSystem, Option, Path, Record, Result } from "effect"
import { Home } from "../Home.ts"
import * as Job from "../Job/Job.ts"
import * as JobFiles from "../Job/JobFiles.ts"
import * as Declaration from "../Package/Declaration.ts"
import { type Directory, File } from "../Paths.ts"
import * as Settings from "../Settings/Settings.ts"
import * as SettingsFile from "../Settings/SettingsFile.ts"
import * as CalibrationFiles from "../Signal/CalibrationFiles.ts"
import * as Skill from "../Skill.ts"
import * as Inspect from "./Inspect.ts"

const localFile = Effect.fn("InspectFiles.localFile")(function*(file: File) {
  const fs = yield* FileSystem.FileSystem
  const present = yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false))

  return { file, present: Inspect.Present.make(present) }
})

const classifyPath = Effect.fn("InspectFiles.classifyPath")(function*(raw: string) {
  const path = yield* Path.Path
  const home = yield* Home
  const resolved = Inspect.Location.make(path.resolve(home.root, raw))

  const owner = Inspect.within(home.root, resolved)
    ? Option.none<Declaration.Package>()
    : yield* Declaration.owner(resolved)

  return Inspect.classify(home.root, resolved, owner)
})

const loadedJobs = Effect.fn("InspectFiles.loadedJobs")(function*() {
  const results = yield* JobFiles.readAll()

  return results.flatMap((result) => Result.isSuccess(result) ? [result.success] : [])
})

const effective = (settings: Settings.Settings, name: Job.SessionName, fallback: Settings.Session): Settings.Session =>
  Result.getOrElse(Settings.resolveSession(settings, name), () => fallback)

const sessionSummaries = (settings: Settings.Settings): ReadonlyArray<Inspect.SessionSummary> => {
  const configured = Record.toEntries(settings.sessions).map(([name, each]): Inspect.SessionSummary => ({
    name,
    configured: Inspect.Configured.make(true),
    settings: effective(settings, name, each)
  }))

  const hasMain = Record.has(settings.sessions, Job.main)

  return [
    ...(hasMain
      ? []
      : [{
        name: Job.main,
        configured: Inspect.Configured.make(false),
        settings: Result.getOrElse(Settings.mainSession(settings), () => ({ extensions: [], skills: [] }))
      }]),
    ...configured
  ]
}

export const overview = Effect.fn("InspectFiles.overview")(function*(agentDir: Directory) {
  const path = yield* Path.Path
  const home = yield* Home
  const settings = yield* SettingsFile.read()
  const jobs = yield* loadedJobs()

  const workers = yield* Effect.forEach(
    Record.toEntries(settings.packages).flatMap(([name, pkg]) =>
      pkg.module === undefined ? [] : [{ name, pkg, source: pkg.module }]
    ),
    ({ name, pkg, source }) =>
      Effect.map(classifyPath(source), (resource): Inspect.Worker => ({
        name,
        resource,
        session: pkg.session,
        groupSession: pkg.groupSession
      }))
  )

  const sessionResources = yield* Effect.forEach(
    Object.values(settings.sessions).flatMap((each) => [...each.extensions, ...each.skills]),
    classifyPath
  )

  const allResources = [
    ...workers.map(({ resource }) => resource),
    ...sessionResources
  ]

  const guides = yield* Declaration.guides([Skill.directory, ...Settings.paths(settings, home.root)])
  const calibration = yield* CalibrationFiles.list()
  const config = yield* localFile(home.settings)
  const soul = yield* localFile(File.make(path.join(agentDir, "APPEND_SYSTEM.md")))
  const models = yield* localFile(File.make(path.join(agentDir, "models.json")))
  const mcp = yield* localFile(File.make(path.join(agentDir, "mcp.json")))

  const report: Inspect.Overview = {
    home: home.root,
    agentDir,
    config,
    person: Settings.personOf(settings),
    soul,
    models,
    mcp,
    skill: Skill.directory,
    workers,
    packages: Inspect.packagesOf(allResources),
    guides,
    sessions: sessionSummaries(settings),
    jobs,
    calibration
  }

  return report
})

export const session = Effect.fn("InspectFiles.session")(function*(name: Job.SessionName, agentDir: Directory) {
  const path = yield* Path.Path
  const home = yield* Home
  const settings = yield* SettingsFile.read()
  const found = Settings.named(settings, name)

  if (Option.isNone(found) && name !== Job.main) {
    return yield* new Inspect.UnknownSession({ session: name, available: Record.keys(settings.sessions) })
  }

  const configured = Inspect.Configured.make(Option.isSome(found))
  const fallback = Option.getOrElse(found, () => ({ extensions: [], skills: [] }))
  const chosen = effective(settings, name, fallback)
  const extensions = yield* Effect.forEach(chosen.extensions, classifyPath)
  const skills = yield* Effect.forEach(chosen.skills, classifyPath)

  const workers = yield* Effect.forEach(
    Object.values(settings.packages).flatMap((pkg) =>
      pkg.module !== undefined && (pkg.session === name || pkg.groupSession === name) ? [pkg.module] : []
    ),
    classifyPath
  )

  const jobs = (yield* loadedJobs()).filter((job) => job.session === name)
  const kinds = Inspect.signalKinds(jobs)
  const calibration = kinds.length === 0 ? undefined : yield* CalibrationFiles.forKinds(settings, kinds)
  const config = yield* localFile(home.settings)
  const soul = yield* localFile(File.make(path.join(agentDir, "APPEND_SYSTEM.md")))

  const report: Inspect.Session = {
    name,
    configured,
    home: home.root,
    config,
    soul,
    skill: Skill.directory,
    settings: chosen,
    extensions,
    skills,
    workers,
    jobs,
    calibration
  }

  return report
})
