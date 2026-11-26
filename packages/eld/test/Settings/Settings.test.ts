import { describe, expect, it } from "@effect/vitest"
import { Result, Schema } from "effect"
import { Job, Settings } from "eld"
import { Directory } from "eld/Paths"

const settings = Schema.decodeSync(Settings.Settings)({
  sessions: { inbox: { extensions: ["extensions/memory.ts"], skills: ["skills/ontology"] }, quiet: {} }
})

const job = (session?: string): Job.Job =>
  Result.getOrThrow(Job.fromFile("job.md", session === undefined ? { every: 5 } : { every: 5, session }, "Go."))

describe("Settings", () => {
  it("gives a job its session's extensions and skills", () => {
    expect(Result.getOrThrow(Settings.resourcesFor(settings, job("inbox")))).toEqual({
      extensions: ["extensions/memory.ts"],
      skills: ["skills/ontology"]
    })
  })

  it("loads nothing for a session that lists nothing", () => {
    expect(Result.getOrThrow(Settings.resourcesFor(settings, job("quiet")))).toEqual({ extensions: [], skills: [] })
  })

  it("loads nothing for a job without a session", () => {
    expect(Result.getOrThrow(Settings.resourcesFor(settings, job()))).toEqual({ extensions: [], skills: [] })
  })

  it("refuses a job whose session eld.json doesn't declare", () => {
    expect(Result.isFailure(Settings.resourcesFor(settings, job("missing")))).toBe(true)
  })

  it("opens main with what eld.json lists for it", () => {
    const withMain = Schema.decodeSync(Settings.Settings)({ sessions: { main: { skills: ["skills/ontology"] } } })

    expect(Settings.mainResources(withMain)).toEqual({ extensions: [], skills: ["skills/ontology"] })
  })

  it("opens main bare when eld.json doesn't list it", () => {
    expect(Settings.mainResources(settings)).toEqual({ extensions: [], skills: [] })
  })

  it("resolves a session's paths from eld's home", () => {
    const home = Directory.make("/Users/eld/.eld")

    const withMain = Schema.decodeSync(Settings.Settings)({
      sessions: { main: { extensions: ["extensions/memory.ts"], skills: ["skills/ontology"] } }
    })

    expect(Settings.under(Settings.mainResources(withMain), home)).toEqual({
      extensions: ["/Users/eld/.eld/extensions/memory.ts"],
      skills: ["/Users/eld/.eld/skills/ontology"]
    })
  })
})
