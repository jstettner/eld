import { describe, expect, it } from "@effect/vitest"
import { Schema } from "effect"
import * as Agent from "eld/Service/Agent"
import { execFileSync } from "node:child_process"

const read = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))
)

const asLaunchdReads = (plist: string) =>
  read(execFileSync("plutil", ["-convert", "json", "-o", "-", "-"], { input: plist, encoding: "utf8" }))

const launch = Schema.decodeSync(Agent.Launch)({
  bin: "/opt/eld & co/packages/eld/src/bin.ts",
  cwd: "/Users/eld",
  log: "/Users/eld/.eld/eld.log",
  environment: { PATH: "/usr/bin:/bin", ELD_HOME: "/Users/eld/.eld" }
})

const service = () => asLaunchdReads(Agent.plist(launch))

describe.skipIf(process.platform !== "darwin")("Agent.plist", () => {
  it("runs `eld start` with whichever node its PATH finds, so a node upgrade doesn't break it", () => {
    expect(service()["ProgramArguments"]).toEqual(["/usr/bin/env", "node", launch.bin, "start"])
  })

  it("passes the environment eld was installed with", () => {
    expect(service()["EnvironmentVariables"]).toEqual(launch.environment)
  })

  it("keeps eld running and logs to eld's home", () => {
    expect(service()).toMatchObject({
      RunAtLoad: true,
      KeepAlive: true,
      WorkingDirectory: launch.cwd,
      StandardOutPath: launch.log,
      StandardErrorPath: launch.log
    })
  })
})
