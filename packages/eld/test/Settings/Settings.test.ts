import { describe, expect, it } from "@effect/vitest"
import { Option, Result, Schema } from "effect"
import { Extension, Job, Settings } from "eld"
import { Directory } from "eld/Paths"

const settings = Schema.decodeSync(Settings.Settings)({
  sessions: { inbox: { extensions: ["extensions/memory.ts"], skills: ["skills/ontology"] }, quiet: {} }
})

const job = (session?: string): Job.Job =>
  Result.getOrThrow(Job.fromFile("job.md", session === undefined ? { every: 5 } : { every: 5, session }, "Go."))

describe("Settings", () => {
  it("reads the person's name and zone from eld.json, and leaves both unset when absent", () => {
    const decode = Schema.decodeUnknownSync(Settings.Settings)

    expect(Settings.personOf(decode({ person: { name: "Rosa Alvarez", zone: "Asia/Tokyo" } }))).toEqual({
      name: "Rosa Alvarez",
      zone: "Asia/Tokyo"
    })
    expect(Settings.personOf(decode({}))).toEqual({})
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

    expect(Result.getOrThrow(Settings.mainSession(withMain))).toEqual({ extensions: [], skills: ["skills/ontology"] })
  })

  it("opens main bare when eld.json doesn't list it", () => {
    expect(Result.getOrThrow(Settings.mainSession(settings))).toEqual({ extensions: [], skills: [] })
  })

  it("resolves a session's paths from eld's home", () => {
    const home = Directory.make("/Users/eld/.eld")

    const withMain = Schema.decodeSync(Settings.Settings)({
      sessions: { main: { extensions: ["extensions/memory.ts"], skills: ["skills/ontology"] } }
    })

    expect(Settings.under(Result.getOrThrow(Settings.mainSession(withMain)), home)).toEqual({
      extensions: ["/Users/eld/.eld/extensions/memory.ts"],
      skills: ["/Users/eld/.eld/skills/ontology"]
    })
  })

  it("resolves extends chains, deduping extensions and skills and overriding scalar fields", () => {
    const parsed = Schema.decodeSync(Settings.Settings)({
      sessions: {
        base: {
          extensions: ["ext/a.ts", "ext/b.ts"],
          skills: ["skills/one"],
          model: "openai-codex/gpt-6.2-astra",
          thinking: "medium",
          mcp: true
        },
        child: {
          extends: "base",
          extensions: ["ext/b.ts", "ext/c.ts"],
          skills: ["skills/two"],
          thinking: "high",
          compactAfterIdle: 600
        }
      }
    })

    expect(Result.getOrThrow(Settings.resolveSession(parsed, Job.SessionName.make("child")))).toEqual({
      extends: "base",
      extensions: ["ext/a.ts", "ext/b.ts", "ext/c.ts"],
      skills: ["skills/one", "skills/two"],
      model: "openai-codex/gpt-6.2-astra",
      thinking: "high",
      mcp: true,
      isolated: undefined,
      tools: undefined,
      compactAfterIdle: 600
    })
  })

  it("fails session resolution on missing extends parent or extends cycles", () => {
    const missing = Schema.decodeSync(Settings.Settings)({
      sessions: { child: { extends: "ghost" } }
    })

    const cyclic = Schema.decodeSync(Settings.Settings)({
      sessions: { a: { extends: "b" }, b: { extends: "a" } }
    })

    const missingResult = Settings.resolveSession(missing, Job.SessionName.make("child"))
    const cyclicResult = Settings.resolveSession(cyclic, Job.SessionName.make("a"))

    expect(Result.isFailure(missingResult)).toBe(true)
    expect(Result.isFailure(cyclicResult)).toBe(true)

    if (Result.isFailure(missingResult)) expect(missingResult.failure).toContain("ghost")

    if (Result.isFailure(cyclicResult)) expect(cyclicResult.failure).toContain("cycle")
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
    expect(Settings.zoneOf(Schema.decodeSync(Settings.Settings)({ person: { zone: "America/New_York" } }))).toEqual(
      Option.some("America/New_York")
    )
    expect(Settings.zoneOf(Schema.decodeSync(Settings.Settings)({}))).toEqual(Option.none())
    expect(() => Schema.decodeSync(Settings.Settings)({ person: { zone: "New York" } })).toThrow()
  })

  it("splits a model name into its provider and id", () => {
    expect(Settings.modelParts(Settings.ModelName.make("openai-codex/gpt-6.2-astra"))).toEqual({
      provider: "openai-codex",
      id: "gpt-6.2-astra"
    })
  })

  it("decodes packages with optional module and default config", () => {
    const decode = Schema.decodeUnknownSync(Settings.Settings, { onExcessProperty: "error" })

    expect(decode({}).packages).toEqual({})

    const parsed = decode({
      packages: {
        bluebubbles: { module: "ext/bb.ts", config: { session: "imessage" } },
        google: { module: "ext/google.ts" },
        ontology: { config: { maxBashNotes: 30 } }
      }
    })

    expect(parsed.packages[Extension.Name.make("bluebubbles")]?.config).toEqual({ session: "imessage" })
    expect(parsed.packages[Extension.Name.make("google")]?.config).toEqual({})
    expect(parsed.packages[Extension.Name.make("ontology")]?.module).toBeUndefined()
    expect(parsed.packages[Extension.Name.make("ontology")]?.config).toEqual({ maxBashNotes: 30 })
    expect(() => decode({ packages: { "Bad Name": {} } })).toThrow()
  })

  it("decodes optional per-session mcp and isolated toggles", () => {
    const decode = Schema.decodeUnknownSync(Settings.Settings, { onExcessProperty: "error" })
    const parsed = decode({ sessions: { main: { mcp: true }, group: { isolated: true }, quiet: {} } })

    expect(Result.getOrThrow(Settings.mainSession(parsed)).mcp).toBe(true)
    expect(Result.getOrThrow(Settings.sessionFor(parsed, job("group"))).isolated).toBe(true)
    expect(Result.getOrThrow(Settings.sessionFor(parsed, job("quiet"))).mcp).toBeUndefined()
    expect(Result.getOrThrow(Settings.sessionFor(parsed, job("quiet"))).isolated).toBeUndefined()
  })
})
