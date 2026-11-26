import { describe, expect, it } from "@effect/vitest"
import { Schema } from "effect"
import { Time } from "eld"
import * as Agent from "eld/Service/Agent"
import { execFileSync } from "node:child_process"

const read = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))
)

const asLaunchdReads = (plist: string) =>
  read(execFileSync("plutil", ["-convert", "json", "-o", "-", "-"], { input: plist, encoding: "utf8" }))

const launch = Schema.decodeSync(Agent.Launch)({
  label: "eld",
  bin: "/opt/eld & co/packages/eld/src/bin.ts",
  arguments: ["start"],
  schedule: Agent.Schedule.cases.Always.make({}),
  cwd: "/Users/eld",
  log: "/Users/eld/.eld/eld.log",
  environment: { PATH: "/usr/bin:/bin", ELD_HOME: "/Users/eld/.eld" }
})

describe.skipIf(process.platform !== "darwin")("Agent.plist", () => {
  const service = asLaunchdReads(Agent.plist(launch))

  it("runs eld with its arguments, through whichever node its PATH finds, so a node upgrade doesn't break it", () => {
    expect(service["Label"]).toBe("eld")
    expect(service["ProgramArguments"]).toEqual(["/usr/bin/env", "node", launch.bin, "start"])
  })

  it("passes the environment eld was installed with", () => {
    expect(service["EnvironmentVariables"]).toEqual(launch.environment)
  })

  it("keeps a service that runs always running, and logs where it's told", () => {
    expect(service).toMatchObject({
      RunAtLoad: true,
      KeepAlive: true,
      WorkingDirectory: launch.cwd,
      StandardOutPath: launch.log,
      StandardErrorPath: launch.log
    })
  })

  it("starts a scheduled agent every so many minutes instead of keeping it alive", () => {
    const every = asLaunchdReads(Agent.plist({
      ...launch,
      label: Agent.Label.make("eld.backup.eld"),
      schedule: Agent.Schedule.cases.Every.make({ minutes: Time.Minutes.make(240) })
    }))

    expect(every["StartInterval"]).toBe(14_400)
    expect(every["KeepAlive"]).toBeUndefined()
  })
})
