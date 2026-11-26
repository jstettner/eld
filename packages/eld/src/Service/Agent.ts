import { Schema } from "effect"
import { Directory, File } from "../Paths.ts"
import * as Time from "../Time.ts"

export const Label = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9.-]*$/)).pipe(
  Schema.brand("AgentLabel")
)

export type Label = typeof Label.Type

export const LABEL = Label.make("eld")

const EnvironmentName = Schema.String.check(Schema.isPattern(/^[A-Z_][A-Z0-9_]*$/)).pipe(
  Schema.brand("EnvironmentName")
)

const EnvironmentValue = Schema.String.pipe(Schema.brand("EnvironmentValue"))

const Argument = Schema.String.pipe(Schema.brand("AgentArgument"))

export const Schedule = Schema.TaggedUnion({
  Always: {},
  Every: { minutes: Time.Minutes }
})

export type Schedule = typeof Schedule.Type

export const Launch = Schema.Struct({
  label: Label,
  bin: File,
  arguments: Schema.Array(Argument),
  schedule: Schedule,
  cwd: Directory,
  log: File,
  environment: Schema.Record(EnvironmentName, EnvironmentValue)
}).annotate({ identifier: "Launch" })

export type Launch = typeof Launch.Type

const escape = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;")

const string = (text: string): string => `<string>${escape(text)}</string>`

const key = (name: string): string => `<key>${escape(name)}</key>`

const timing = (schedule: Schedule): ReadonlyArray<string> =>
  Schedule.match(schedule, {
    Always: () => [key("KeepAlive"), "<true/>"],
    Every: ({ minutes }) => [key("StartInterval"), `<integer>${minutes * 60}</integer>`]
  })

export const plist = (launch: Launch): string =>
  [
    "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
    "<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">",
    "<plist version=\"1.0\">",
    "<dict>",
    key("Label"),
    string(launch.label),
    key("ProgramArguments"),
    `<array>${["/usr/bin/env", "node", launch.bin, ...launch.arguments].map(string).join("")}</array>`,
    key("EnvironmentVariables"),
    `<dict>${Object.entries(launch.environment).map(([name, value]) => key(name) + string(value)).join("")}</dict>`,
    key("WorkingDirectory"),
    string(launch.cwd),
    key("StandardOutPath"),
    string(launch.log),
    key("StandardErrorPath"),
    string(launch.log),
    key("RunAtLoad"),
    "<true/>",
    ...timing(launch.schedule),
    key("ProcessType"),
    string("Background"),
    "</dict>",
    "</plist>",
    ""
  ].join("\n")
