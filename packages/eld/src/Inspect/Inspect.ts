import { Array, Option, Schema, Struct } from "effect"
import { isAbsolute, join, relative, sep } from "node:path"
import * as Job from "../Job/Job.ts"
import * as Trigger from "../Job/Trigger.ts"
import * as Declaration from "../Package/Declaration.ts"
import { absolute, Directory, File } from "../Paths.ts"
import * as Settings from "../Settings/Settings.ts"
import * as Calibration from "../Signal/Calibration.ts"
import type * as Kind from "../Signal/Kind.ts"

export const Location = Schema.String.check(absolute).pipe(Schema.brand("InspectLocation"))

export type Location = typeof Location.Type

export const Present = Schema.Boolean.pipe(Schema.brand("InspectPresent"))

export type Present = typeof Present.Type

export const Configured = Schema.Boolean.pipe(Schema.brand("InspectConfigured"))

export type Configured = typeof Configured.Type

export const Layer = Schema.TaggedUnion({
  Runtime: { package: Schema.optional(Declaration.Package) },
  Local: {}
}).annotate({ identifier: "InspectLayer" })

export type Layer = typeof Layer.Type

export const Resource = Schema.Struct({
  path: Location,
  layer: Layer
}).annotate({ identifier: "InspectResource" })

export type Resource = typeof Resource.Type

export const Listener = Schema.Struct({
  resource: Resource,
  session: Job.SessionName,
  groupSession: Schema.optional(Job.SessionName)
}).annotate({ identifier: "InspectListener" })

export type Listener = typeof Listener.Type

const LocalFile = Schema.Struct({
  file: File,
  present: Present
}).annotate({ identifier: "InspectLocalFile" })

type LocalFile = typeof LocalFile.Type

export const Session = Schema.Struct({
  name: Job.SessionName,
  configured: Configured,
  home: Directory,
  config: LocalFile,
  soul: LocalFile,
  skill: Directory,
  settings: Settings.Session,
  extensions: Schema.Array(Resource),
  skills: Schema.Array(Resource),
  listeners: Schema.Array(Resource),
  jobs: Schema.Array(Job.Job),
  calibration: Schema.optional(Calibration.Calibration)
}).annotate({ identifier: "InspectSession" })

export type Session = typeof Session.Type

export const SessionSummary = Session.mapFields(Struct.pick(["name", "configured", "settings"])).annotate({
  identifier: "InspectSessionSummary"
})

export type SessionSummary = typeof SessionSummary.Type

export const Overview = Schema.Struct({
  home: Directory,
  agentDir: Directory,
  config: LocalFile,
  person: Settings.Person,
  soul: LocalFile,
  models: LocalFile,
  mcp: LocalFile,
  skill: Directory,
  listeners: Schema.Array(Listener),
  sensors: Schema.Array(Resource),
  packages: Schema.Array(Declaration.Package),
  guides: Schema.Array(Declaration.Guide),
  sessions: Schema.Array(SessionSummary),
  jobs: Schema.Array(Job.Job),
  calibration: Schema.Array(File)
}).annotate({ identifier: "InspectOverview" })

export type Overview = typeof Overview.Type

export class UnknownSession extends Schema.TaggedError<UnknownSession>()("UnknownSession", {
  session: Job.SessionName,
  available: Schema.Array(Job.SessionName)
}) {
  override get message(): string {
    const known = this.available.length === 0
      ? ""
      : `; configured sessions: ${this.available.join(", ")}`

    return `eld.json has no session named ${this.session}${known}`
  }
}

export const within = (directory: Directory, target: Location): boolean => {
  const rel = relative(directory, target)

  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

export const classify = (
  home: Directory,
  target: Location,
  owner: Option.Option<Declaration.Package>
): Resource => ({
  path: target,
  layer: within(home, target)
    ? Layer.cases.Local.make({})
    : Layer.cases.Runtime.make({ package: Option.getOrUndefined(owner) })
})

export const signalKinds = (jobs: ReadonlyArray<Job.Job>): ReadonlyArray<Kind.Kind> =>
  Array.dedupe(
    jobs.flatMap((job) =>
      Trigger.Trigger.match(job.trigger, {
        Cron: () => [],
        Every: () => [],
        Signals: ({ kinds }) => [...kinds]
      })
    )
  ).toSorted()

export const packagesOf = (resources: ReadonlyArray<Resource>): ReadonlyArray<Declaration.Package> => {
  const found = resources.flatMap((resource) =>
    Layer.match(resource.layer, {
      Local: () => [],
      Runtime: ({ package: pkg }) => pkg === undefined ? [] : [pkg]
    })
  )

  return found
    .filter((one, index) => found.findIndex((other) => other.directory === one.directory) === index)
    .toSorted((left, right) => left.name.localeCompare(right.name))
}

const isRuntime = (resource: Resource): boolean => Layer.guards.Runtime(resource.layer)

const isLocal = (resource: Resource): boolean => Layer.guards.Local(resource.layer)

const row = (label: string, value: string): readonly [string, string] => [label, value]

const aligned = (indent: string, rows: ReadonlyArray<readonly [string, string]>): ReadonlyArray<string> => {
  const width = rows.reduce((best, [label]) => Math.max(best, label.length), 0)

  return rows.map(([label, value]) => label === "" ? `${indent}${value}` : `${indent}${label.padEnd(width)}  ${value}`)
}

const subsection = (
  title: string,
  rows: ReadonlyArray<readonly [string, string]>
): ReadonlyArray<string> => rows.length === 0 ? [] : [`  ${title}`, ...aligned("    ", rows)]

const resourceRow = (resource: Resource, suffix: Option.Option<string>): readonly [string, string] => {
  const label = Layer.match(resource.layer, {
    Local: () => "",
    Runtime: ({ package: pkg }) => pkg?.name ?? ""
  })

  return [label, Option.match(suffix, { onNone: () => resource.path, onSome: (text) => `${resource.path} ${text}` })]
}

const triggerText = (trigger: Trigger.Trigger): string =>
  Trigger.Trigger.match(trigger, {
    Cron: ({ expression, zone }) => zone === undefined ? `cron: ${expression}` : `cron: ${expression} (${zone})`,
    Every: ({ minutes }) => `every: ${minutes}m`,
    Signals: ({ kinds }) => `on: ${kinds.join(", ")}`
  })

const sessionDetails = (session: Settings.Session): ReadonlyArray<string> => [
  ...(session.model === undefined ? [] : [session.model]),
  ...(session.thinking === undefined ? [] : [`thinking: ${session.thinking}`])
]

const describeSession = ({ configured, settings }: SessionSummary): string => {
  if (!configured) return "(not configured; defaults)"

  const details = sessionDetails(settings)

  return details.length === 0 ? "(defaults)" : details.join(", ")
}

const jobRow = (home: Directory, job: Job.Job, includeSession: boolean): readonly [string, string] => {
  const notes = [
    triggerText(job.trigger),
    ...(includeSession && job.session !== undefined ? [`session: ${job.session}`] : []),
    ...(job.fresh === true ? ["fresh"] : [])
  ]

  return [job.name, `${join(home, "jobs", `${job.name}.md`)} (${notes.join("; ")})`]
}

const coreLines = (skill: Directory): ReadonlyArray<string> =>
  subsection("core", [
    ["hooks", "eld-environment, eld-decisions"],
    ["skill", `eld (${skill})`]
  ])

const fileStatus = ({ file, present }: LocalFile, note: Option.Option<string>): string => {
  if (!present) return `${file} (not written yet)`

  return Option.match(note, {
    onNone: () => file,
    onSome: (text) => text === "" ? file : `${file} (${text})`
  })
}

const personNote = (person: Settings.Person): Option.Option<string> => {
  const parts = [
    ...(person.name === undefined ? [] : [`person: ${person.name}`]),
    ...(person.zone === undefined ? [] : [`zone: ${person.zone}`])
  ]

  return parts.length === 0 ? Option.none() : Option.some(parts.join(", "))
}

const listenerNote = (listener: Listener): string =>
  listener.groupSession === undefined
    ? `-> session: ${listener.session}`
    : `-> session: ${listener.session}, groups: ${listener.groupSession}`

export const formatOverview = (report: Overview): string => {
  const runtimeListeners = report.listeners.filter(({ resource }) => isRuntime(resource))
  const localListeners = report.listeners.filter(({ resource }) => isLocal(resource))
  const runtimeSensors = report.sensors.filter(isRuntime)
  const localSensors = report.sensors.filter(isLocal)

  const runtime = [
    ...coreLines(report.skill),
    ...subsection(
      "listeners",
      runtimeListeners.map((listener) => resourceRow(listener.resource, Option.some(listenerNote(listener))))
    ),
    ...subsection("sensors", runtimeSensors.map((resource) => resourceRow(resource, Option.none()))),
    ...subsection("packages", report.packages.map((pkg): readonly [string, string] => [pkg.name, pkg.directory])),
    ...subsection(
      "signal guides",
      report.guides.toSorted((left, right) => left.kind.localeCompare(right.kind)).map((guide): readonly [
        string,
        string
      ] => [guide.kind, guide.file])
    )
  ]

  const localTop: ReadonlyArray<readonly [string, string]> = [
    row("config", fileStatus(report.config, personNote(report.person))),
    row("soul", fileStatus(report.soul, Option.none())),
    ...(report.models.present ? [row("models", report.models.file)] : []),
    ...(report.mcp.present ? [row("mcp", report.mcp.file)] : [])
  ]

  const local = [
    ...aligned("  ", localTop),
    ...subsection(
      "listeners",
      localListeners.map((listener) => resourceRow(listener.resource, Option.some(listenerNote(listener))))
    ),
    ...subsection("sensors", localSensors.map((resource) => resourceRow(resource, Option.none()))),
    ...subsection(
      "sessions",
      report.sessions.map((each): readonly [string, string] => [each.name, describeSession(each)])
    ),
    ...subsection("jobs", report.jobs.map((job) => jobRow(report.home, job, true))),
    ...subsection("calibration", report.calibration.map((file): readonly [string, string] => ["", file]))
  ]

  return [
    `eld home: ${report.home}`,
    `pi agent: ${report.agentDir}`,
    "",
    "Runtime (shipped, read-only):",
    ...runtime,
    "",
    "Local config (yours):",
    ...local
  ].join("\n")
}

export const formatSession = (report: Session): string => {
  const details = sessionDetails(report.settings)
  const heading = details.length === 0 ? `Session: ${report.name}` : `Session: ${report.name} (${details.join(", ")})`

  const runtimeExtensions = report.extensions.filter(isRuntime)
  const localExtensions = report.extensions.filter(isLocal)
  const runtimeSkills = report.skills.filter(isRuntime)
  const localSkills = report.skills.filter(isLocal)
  const runtimeListeners = report.listeners.filter(isRuntime)
  const localListeners = report.listeners.filter(isLocal)

  const guides = report.calibration === undefined
    ? []
    : report.calibration.kinds.flatMap((entry): ReadonlyArray<readonly [string, string]> =>
      entry.guide === undefined ? [] : [[entry.kind, entry.guide]]
    )

  const calibrationRows = report.calibration === undefined
    ? []
    : [
      row(
        "general",
        report.calibration.general.written
          ? report.calibration.general.file
          : `${report.calibration.general.file} (not written yet)`
      ),
      ...report.calibration.kinds.map((entry) =>
        row(entry.kind, entry.notes.written ? entry.notes.file : `${entry.notes.file} (not written yet)`)
      )
    ]

  const runtime = [
    ...coreLines(report.skill),
    ...subsection("extensions", runtimeExtensions.map((resource) => resourceRow(resource, Option.none()))),
    ...subsection("skills", runtimeSkills.map((resource) => resourceRow(resource, Option.none()))),
    ...subsection("listeners", runtimeListeners.map((resource) => resourceRow(resource, Option.none()))),
    ...subsection("signal guides", guides)
  ]

  const configNote = Option.some(report.configured ? `sessions.${report.name}` : "not configured; defaults")

  const localTop: ReadonlyArray<readonly [string, string]> = [
    row("config", fileStatus(report.config, configNote)),
    row("soul", fileStatus(report.soul, Option.none())),
    ...(report.settings.tools === undefined ? [] : [row("tools", report.settings.tools.join(", "))]),
    ...(report.settings.mcp === true ? [row("mcp", "enabled")] : []),
    ...(report.settings.compactAfterIdle === undefined
      ? []
      : [row("idle compact", `${report.settings.compactAfterIdle} minutes`)])
  ]

  const local = [
    ...aligned("  ", localTop),
    ...subsection("extensions", localExtensions.map((resource) => resourceRow(resource, Option.none()))),
    ...subsection("skills", localSkills.map((resource) => resourceRow(resource, Option.none()))),
    ...subsection("listeners", localListeners.map((resource) => resourceRow(resource, Option.none()))),
    ...subsection("jobs", report.jobs.map((job) => jobRow(report.home, job, false))),
    ...subsection("calibration", calibrationRows)
  ]

  return [
    heading,
    "",
    "Runtime (shipped, read-only):",
    ...runtime,
    "",
    "Local config (yours):",
    ...local
  ].join("\n")
}
