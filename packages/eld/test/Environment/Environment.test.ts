import {
  type AgentStartEvent,
  type BashToolCallEvent,
  DefaultResourceLoader,
  type ToolResultEvent
} from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { DateTime, Effect, FileSystem, Option } from "effect"
import { Extension, Job, Settings, Thread, Trigger } from "eld"
import * as Environment from "eld/Environment/Environment"
import { extension } from "eld/Environment/extension"
import { Directory } from "eld/Paths"
import * as Skill from "eld/Skill"

const home = Directory.make("/Users/someone/.eld")

const index = Skill.Index.make("Where eld keeps things, and which reference to read when.")

const now = DateTime.makeZonedUnsafe("2026-11-26T13:41:00Z", { timeZone: "America/New_York" })

const job = Environment.Run.cases.Job.make({ job: Job.Name.make("morning-brief") })

const chat = (channel?: string) =>
  Environment.Run.cases.Chat.make({
    listener: Extension.Name.make("bluebubbles"),
    thread: Thread.Name.make("+15551234567"),
    channel: channel === undefined ? undefined : Extension.Channel.make(channel)
  })

const interactive = Environment.Run.cases.Interactive.make({})

const unattended = /no one can interrupt it/

const sectionFrom = (person: Settings.Person) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const directory = yield* fs.makeTempDirectoryScoped()

    const handlers = yield* Effect.promise(async () => {
      const loader = new DefaultResourceLoader({
        cwd: directory,
        agentDir: directory,
        extensionFactories: [extension(job, home, person, index)],
        noSkills: true,
        noPromptTemplates: true,
        noThemes: true,
        noContextFiles: true
      })

      await loader.reload()

      return loader.getExtensions().extensions[0]?.handlers.get("before_agent_start") ?? []
    })

    const sections: Record<string, string> = {}

    yield* Effect.promise(async () => {
      for (const handler of handlers) await handler({ systemPromptOptions: { sections, skills: [] } })
    })

    return sections
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

describe("Environment", () => {
  it("tells the model the time in the person's zone", () => {
    const section = Environment.clock(now)

    expect(section).toContain("November 26, 2026")
    expect(section).toContain("8:41 AM")
    expect(section).toContain("America/New_York")
  })

  it("lists the coming days with their weekdays, across the end of the month", () => {
    const section = Environment.calendar(now)

    expect(section).toContain("Fri 2026-11-27")
    expect(section).toContain("Tue 2026-12-01")
    expect(section).toContain("Wed 2026-12-02")
    expect(section).not.toContain("Thu 2026-11-26")
  })

  it("keeps the coming days the same all day, so they're sent again only when the date changes", () => {
    const evening = DateTime.makeZonedUnsafe("2026-11-27T04:30:00Z", { timeZone: "America/New_York" })
    const tomorrow = DateTime.makeZonedUnsafe("2026-11-27T05:30:00Z", { timeZone: "America/New_York" })

    expect(Environment.calendar(evening)).toBe(Environment.calendar(now))
    expect(Environment.calendar(tomorrow)).not.toBe(Environment.calendar(now))
    expect(Environment.clock(evening)).not.toBe(Environment.clock(now))
  })

  it("names the job, and says no one is watching it", () => {
    const section = Environment.describe(job, home, index, Option.none())

    expect(section).toContain("morning-brief")
    expect(section).toMatch(unattended)
  })

  it("names who a chat is with and where its reply goes, with the listener's channel line", () => {
    const section = Environment.describe(chat("Replies are texts."), home, index, Option.none())

    expect(section).toContain("+15551234567")
    expect(section).toContain("bluebubbles")
    expect(section).toContain("Replies are texts.")
    expect(section).toMatch(unattended)
  })

  it("leaves out a channel line the listener doesn't give", () => {
    expect(Environment.describe(chat(), home, index, Option.none())).not.toContain("undefined")
  })

  it("doesn't call the interactive terminal unattended", () => {
    expect(Environment.describe(interactive, home, index, Option.none())).not.toMatch(unattended)
  })

  it("keeps the model away from the secrets file, wherever eld's home is", () => {
    expect(Environment.describe(job, Directory.make("/srv/eld-home"), index, Option.none())).toContain(
      "Never read /srv/eld-home/secrets.json"
    )
  })

  it("points the model at eld's home, whichever it is", () => {
    const elsewhere = Directory.make("/srv/eld-home")

    expect(Environment.describe(job, elsewhere, index, Option.none())).toContain("/srv/eld-home/eld.json")
  })

  it("draws the line between the person's local configuration and the eld runtime", () => {
    const elsewhere = Directory.make("/srv/eld-home")
    const section = Environment.describe(chat(), elsewhere, index, Option.none())

    expect(section).toContain("/srv/eld-home/skills/")
    expect(section).toContain("/srv/eld-home/calibration/")
    expect(section).toMatch(/never edit.*runtime/i)
    expect(section).toMatch(/which layer/i)
  })

  it.effect("puts the section into the system prompt of every run", () =>
    Effect.gen(function*() {
      expect((yield* sectionFrom({}))["eld"]).toContain("morning-brief")
    }))

  it.effect("tells the time in the person's zone from eld.json", () =>
    Effect.gen(function*() {
      const sections = yield* sectionFrom({ zone: Trigger.Zone.make("Asia/Tokyo") })

      expect(sections["eld-clock"]).toContain("Asia/Tokyo")
      expect(sections["eld-calendar"]).toMatch(/^Coming days: \w{3} \d{4}-\d{2}-\d{2};/)
    }))

  it.effect("keeps the time out of the eld section, so the section stays the same from turn to turn", () =>
    Effect.gen(function*() {
      const sections = yield* sectionFrom({ zone: Trigger.Zone.make("Asia/Tokyo") })

      expect(sections["eld"]).not.toContain("Asia/Tokyo")
    }))

  it("carries the eld skill in a chat and the terminal, and says where its references are", () => {
    for (const run of [interactive, chat()]) {
      const section = Environment.describe(run, home, index, Option.none())

      expect(section).toContain(index)
      expect(section).toContain(Skill.directory)
    }
  })

  it("leaves the eld skill out of a job, pointing at where to read it instead", () => {
    const section = Environment.describe(job, home, index, Option.none())

    expect(section).not.toContain(index)
    expect(section).toContain(`${Skill.directory}/SKILL.md`)
  })

  it("names the person eld works for, and says the instructions' person and user are them", () => {
    const name = Option.some(Settings.PersonName.make("Rosa Alvarez"))

    for (const run of [interactive, chat(), job]) {
      const section = Environment.describe(run, home, index, name)

      expect(section).toContain("You work for Rosa Alvarez")
      expect(section).toMatch(/"the user" in your instructions and skills mean Rosa Alvarez/)
      expect(section).not.toContain("Ask them")
    }
  })

  it("asks a person it can talk to for their name, and where to record it, but never in a job", () => {
    for (const run of [interactive, chat()]) {
      const section = Environment.describe(run, home, index, Option.none())

      expect(section).toContain("Ask them")
      expect(section).toContain(`${home}/eld.json`)
      expect(section).toContain("eld check")
    }

    expect(Environment.describe(job, home, index, Option.none())).not.toContain("Ask them")
  })

  it("says every run is the same assistant, and where to look for what the others did", () => {
    const section = Environment.describe(chat(), home, index, Option.none())

    expect(section).toContain("same assistant")
    expect(section).toContain(`${home}/eld.log`)
  })

  it.effect("turns a shell read of a skill back to the read tool", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()

      const handlers = yield* Effect.promise(async () => {
        const loader = new DefaultResourceLoader({
          cwd: directory,
          agentDir: directory,
          extensionFactories: [extension(job, home, {}, index)],
          noSkills: true,
          noPromptTemplates: true,
          noThemes: true,
          noContextFiles: true
        })

        await loader.reload()

        return loader.getExtensions().extensions[0]?.handlers.get("tool_call") ?? []
      })

      const outcome = (command: string) =>
        Effect.promise(async () => {
          const results = await Promise.all(
            handlers.map((handler) => handler({ toolName: "bash", input: { command } }))
          )

          return results.find((each) => each !== undefined)
        })

      expect(yield* outcome("cat /opt/eld/packages/ontology/skills/ontology/SKILL.md")).toMatchObject({ block: true })
      expect(yield* outcome("ls ~/ontology")).toBeUndefined()
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("refuses a run's third identical call with an unchanged result, and forgets calls when the next turn starts", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()

      const handlers = yield* Effect.promise(async () => {
        const loader = new DefaultResourceLoader({
          cwd: directory,
          agentDir: directory,
          extensionFactories: [extension(chat(), home, {}, index)],
          noSkills: true,
          noPromptTemplates: true,
          noThemes: true,
          noContextFiles: true
        })

        await loader.reload()

        return loader.getExtensions().extensions[0]?.handlers ?? new Map()
      })

      const fire = (name: string, event: AgentStartEvent | BashToolCallEvent | ToolResultEvent) =>
        Effect.promise(async () => {
          const results = await Promise.all((handlers.get(name) ?? []).map((handler) => handler(event, {})))

          return results.find((each) => each !== undefined)
        })

      const input = { command: "cd ~/ontology && rg -i \"pr\\b\" tasks/ -n | head -20" }

      const search = (id: string) =>
        fire("tool_call", { type: "tool_call", toolCallId: id, toolName: "bash", input }).pipe(
          Effect.tap((verdict) =>
            verdict === undefined
              ? fire("tool_result", {
                type: "tool_result",
                toolCallId: id,
                toolName: "bash",
                input,
                content: [{ type: "text", text: "tasks/Review unsubscribe candidates together.md:65: …" }],
                isError: false,
                details: undefined
              })
              : Effect.void
          )
        )

      expect(yield* search("1")).toBeUndefined()
      expect(yield* search("2")).toBeUndefined()
      expect(yield* search("3")).toMatchObject({ block: true })

      yield* fire("agent_start", { type: "agent_start" })

      expect(yield* search("4")).toBeUndefined()
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
