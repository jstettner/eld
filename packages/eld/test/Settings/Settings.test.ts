import { describe, expect, it } from "@effect/vitest"
import { Option, Result, Schema } from "effect"
import { Job, Settings } from "eld"
import { Directory } from "eld/Paths"

const settings = Schema.decodeSync(Settings.Settings)({
  sessions: { inbox: { extensions: ["extensions/memory.ts"], skills: ["skills/ontology"] }, quiet: {} }
})

const job = (session?: string): Job.Job =>
  Result.getOrThrow(Job.fromFile("job.md", session === undefined ? { every: 5 } : { every: 5, session }, "Go."))

describe("Settings", () => {
  it("reads the person's name from eld.json, beside the zone, and leaves both unset when absent", () => {
    const decode = Schema.decodeUnknownSync(Settings.Settings)

    expect(Settings.personOf(decode({ zone: "Asia/Tokyo", person: { name: "Rosa Alvarez" } }))).toEqual({
      name: "Rosa Alvarez",
      zone: "Asia/Tokyo"
    })
    expect(Settings.personOf(decode({}))).toEqual({ name: undefined, zone: undefined })
    expect(() => decode({ person: { name: "" } })).toThrow()
  })

  it("gives a job its session's extensions and skills", () => {
    expect(Result.getOrThrow(Settings.sessionFor(settings, job("inbox")))).toEqual({
      extensions: ["extensions/memory.ts"],
      skills: ["skills/ontology"]
    })
  })

  it("loads nothing for a session that lists nothing", () => {
    expect(Result.getOrThrow(Settings.sessionFor(settings, job("quiet")))).toEqual({ extensions: [], skills: [] })
  })

  it("loads nothing for a job without a session", () => {
    expect(Result.getOrThrow(Settings.sessionFor(settings, job()))).toEqual({ extensions: [], skills: [] })
  })

  it("refuses a job whose session eld.json doesn't declare", () => {
    expect(Result.isFailure(Settings.sessionFor(settings, job("missing")))).toBe(true)
  })

  it("opens main with what eld.json lists for it", () => {
    const withMain = Schema.decodeSync(Settings.Settings)({ sessions: { main: { skills: ["skills/ontology"] } } })

    expect(Settings.mainSession(withMain)).toEqual({ extensions: [], skills: ["skills/ontology"] })
  })

  it("opens main bare when eld.json doesn't list it", () => {
    expect(Settings.mainSession(settings)).toEqual({ extensions: [], skills: [] })
  })

  it("resolves a session's paths from eld's home", () => {
    const home = Directory.make("/Users/eld/.eld")

    const withMain = Schema.decodeSync(Settings.Settings)({
      sessions: { main: { extensions: ["extensions/memory.ts"], skills: ["skills/ontology"] } }
    })

    expect(Settings.under(Settings.mainSession(withMain), home)).toEqual({
      extensions: ["/Users/eld/.eld/extensions/memory.ts"],
      skills: ["/Users/eld/.eld/skills/ontology"]
    })
  })

  it("reads a session's model, thinking and tools", () => {
    const withDream = Schema.decodeSync(Settings.Settings)({
      sessions: { dream: { model: "openai-codex/gpt-6.2-astra", thinking: "high", tools: ["read", "edit"] } }
    })

    expect(Result.getOrThrow(Settings.sessionFor(withDream, job("dream")))).toMatchObject({
      model: "openai-codex/gpt-6.2-astra",
      thinking: "high",
      tools: ["read", "edit"]
    })
  })

  it.each([
    ["a model without its provider", { model: "gpt-6.2-astra" }],
    ["an unknown thinking level", { thinking: "extreme" }]
  ])("refuses %s", (_, session) => {
    expect(() => Schema.decodeUnknownSync(Settings.Settings)({ sessions: { dream: session } })).toThrow()
  })

  it("reads the person's time zone, and has none unless eld.json gives one", () => {
    expect(Settings.zoneOf(Schema.decodeSync(Settings.Settings)({ zone: "America/New_York" }))).toEqual(
      Option.some("America/New_York")
    )
    expect(Settings.zoneOf(Schema.decodeSync(Settings.Settings)({}))).toEqual(Option.none())
    expect(() => Schema.decodeSync(Settings.Settings)({ zone: "New York" })).toThrow()
  })

  it("splits a model name into its provider and id", () => {
    expect(Settings.modelParts(Settings.ModelName.make("openai-codex/gpt-6.2-astra"))).toEqual({
      provider: "openai-codex",
      id: "gpt-6.2-astra"
    })
  })

  it("decodes a listener's optional groupSession", () => {
    const decode = Schema.decodeUnknownSync(Settings.Settings)

    const withGroup = decode({
      listeners: [{ module: "ext/bb.ts", session: "imessage", groupSession: "imessage-group", config: {} }]
    })

    const withoutGroup = decode({
      listeners: [{ module: "ext/bb.ts", session: "imessage", config: {} }]
    })

    expect(withGroup.listeners[0]?.groupSession).toBe("imessage-group")
    expect(withoutGroup.listeners[0]?.groupSession).toBeUndefined()
  })

  it("decodes per-package config under packages, defaulting to empty and rejecting invalid names", () => {
    const decode = Schema.decodeUnknownSync(Settings.Settings, { onExcessProperty: "error" })

    expect(decode({}).packages).toEqual({})
    expect(decode({ packages: { ontology: { maxBashNotes: 30 } } }).packages).toEqual({
      ontology: { maxBashNotes: 30 }
    })
    expect(() => decode({ packages: { "Bad Name": {} } })).toThrow()
  })

  it("decodes optional per-session mcp toggle", () => {
    const decode = Schema.decodeUnknownSync(Settings.Settings, { onExcessProperty: "error" })
    const parsed = decode({ sessions: { main: { mcp: true }, quiet: {} } })

    expect(Settings.mainSession(parsed).mcp).toBe(true)
    expect(Result.getOrThrow(Settings.sessionFor(parsed, job("quiet"))).mcp).toBeUndefined()
  })
})
