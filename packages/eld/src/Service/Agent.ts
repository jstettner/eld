import { Schema } from "effect"
import { Directory, File } from "../Paths.ts"

export const LABEL = "eld"

export const Launch = Schema.Struct({
  node: File,
  bin: File,
  cwd: Directory,
  log: File,
  environment: Schema.Record(Schema.String, Schema.String)
}).annotate({ identifier: "Launch" })

export type Launch = typeof Launch.Type

const escape = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;")

const string = (text: string): string => `<string>${escape(text)}</string>`

const key = (name: string): string => `<key>${escape(name)}</key>`

export const plist = (launch: Launch): string =>
  [
    "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
    "<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">",
    "<plist version=\"1.0\">",
    "<dict>",
    key("Label"),
    string(LABEL),
    key("ProgramArguments"),
    `<array>${[launch.node, launch.bin, "start"].map(string).join("")}</array>`,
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
    key("KeepAlive"),
    "<true/>",
    key("ProcessType"),
    string("Background"),
    "</dict>",
    "</plist>",
    ""
  ].join("\n")
