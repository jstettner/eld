import {
  type AgentStartEvent,
  type BashToolCallEvent,
  type ContextWithSystemEvent,
  DefaultResourceLoader,
  type ToolResultEvent
} from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { DateTime, Effect, FileSystem, Option, Path, Predicate, Schema } from "effect"
import { Extension, Job, Settings, Thread, Trigger } from "eld"
import * as Environment from "eld/Environment/Environment"
import { extension } from "eld/Environment/extension"
import { Directory } from "eld/Paths"
import * as Calibration from "eld/Signal/Calibration"
import * as Skill from "eld/Skill"

type Message = ContextWithSystemEvent["messages"][number]

type User = Extract<Message, { readonly role: "user" }>

type Assistant = Extract<Message, { readonly role: "assistant" }>

type System = Extract<Message, { readonly role: "system" }>

const home = Directory.make("/Users/someone/.eld")

const index = Skill.Index.make("Where eld keeps things, and which reference to read when.")

const newYork = DateTime.zoneMakeNamedUnsafe("America/New_York")

const instant = (iso: string): number => DateTime.toEpochMillis(DateTime.makeUnsafe(iso))

const user = (content: User["content"], iso: string): User => ({
  role: "user",
  content,
  timestamp: instant(iso)
})

const system = (content: string): System => ({
  role: "system",
  content,
  timestamp: 0
})

const assistant = (text: string, iso: string, provider: string, model: string): Assistant => ({
  role: "assistant",
  content: [{ type: "text", text }],
  api: "openai-completions",
  provider,
  model,
  usage: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
  },
  stopReason: "stop",
  timestamp: instant(iso)
})

const firstText = (message: Message | undefined): string => {
  if (message === undefined || (message.role !== "user" && message.role !== "assistant")) return ""

  if (!Array.isArray(message.content)) return message.content

  const first = message.content[0]

  return first !== undefined && first.type === "text" ? first.text : ""
}

const job = Environment.Run.cases.Job.make({ job: Job.Name.make("morning-brief") })

const chat = (channel?: string) =>
  Environment.Run.cases.Chat.make({
    listener: Extension.Name.make("bluebubbles"),
    thread: Thread.Name.make("+15551234567"),
    channel: channel === undefined ? undefined : Extension.Channel.make(channel)
  })

const interactive = Environment.Run.cases.Interactive.make({})

const configured = Environment.Fresh.make(false)

const fresh = Environment.Fresh.make(true)

const unattended = /no one can interrupt it/

const handlersFrom = (person: Settings.Person) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const directory = yield* fs.makeTempDirectoryScoped()

    return yield* Effect.promise(async () => {
      const loader = new DefaultResourceLoader({
        cwd: directory,
        agentDir: directory,
        extensionFactories: [extension(job, home, person, index, configured)],
        noSkills: true,
        noPromptTemplates: true,
        noThemes: true,
        noContextFiles: true
      })

      await loader.reload()

      return loader.getExtensions().extensions[0]?.handlers ?? new Map()
    })
  })

const sectionFrom = (person: Settings.Person) =>
  Effect.gen(function*() {
    const handlers = yield* handlersFrom(person)
    const sections: Record<string, string> = {}

    yield* Effect.promise(async () => {
      for (const handler of handlers.get("before_agent_start") ?? []) {
        await handler({ systemPromptOptions: { sections, skills: [] } })
      }
    })

    return sections
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

const isMessage = (value: unknown): value is Message => Predicate.isObject(value) && "role" in value

const decodeProjected = Schema.decodeUnknownOption(
  Schema.Struct({ messages: Schema.Array(Schema.declare(isMessage)) })
)

const projectedFrom = (person: Settings.Person, messages: ReadonlyArray<Message>) =>
  Effect.gen(function*() {
    const handlers = yield* handlersFrom(person)

    return yield* Effect.promise(async () => {
      let current = messages

      for (const handler of handlers.get("context_with_system") ?? []) {
        const result = decodeProjected(await handler({ type: "context_with_system", messages: current }))

        if (Option.isSome(result)) current = result.value.messages
      }

      return current
    })
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

describe("Environment", () => {
  it("stamps each user message in the person's zone, with coming days across month boundaries on the first message of the day", () => {
    const stamped = Environment.stamp([user("what's next?", "2026-11-26T13:41:00Z")], newYork)
    const text = firstText(stamped[0])

    expect(text).toContain("November 26, 2026")
    expect(text).toContain("8:41 AM")
    expect(text).toContain("America/New_York")
    expect(text).toContain("Fri 2026-11-27")
    expect(text).toContain("Tue 2026-12-01")
    expect(text).toContain("Wed 2026-12-02")
    expect(text).not.toContain("Thu 2026-11-26")
    expect(text).toContain("what's next?")
  })

  it("omits coming days on later messages the same local day, and sends them again when the date rolls over", () => {
    const stamped = Environment.stamp(
      [
        user("morning", "2026-11-26T13:41:00Z"),
        user("late night", "2026-11-27T04:30:00Z"),
        user("next day", "2026-11-27T05:30:00Z"),
        user("later next day", "2026-11-27T14:00:00Z")
      ],
      newYork
    )

    expect(firstText(stamped[0])).toContain("Coming days: Fri 2026-11-27")
    expect(firstText(stamped[1])).not.toContain("Coming days:")
    expect(firstText(stamped[1])).toContain("11:30 PM")
    expect(firstText(stamped[2])).toContain("Coming days: Sat 2026-11-28")
    expect(firstText(stamped[3])).not.toContain("Coming days:")
  })

  it("keeps earlier stamped messages identical as new turns arrive, and leaves system and zero-timestamp messages alone", () => {
    const lead = system("static prompt")
    const first = user([{ type: "text", text: "hi" }], "2026-11-26T13:41:00Z")
    const unstamped: User = { role: "user", content: "synthetic", timestamp: 0 }
    const turnOne = Environment.stamp([lead, first, unstamped], newYork)
    const turnTwo = Environment.stamp([lead, first, unstamped, user("follow up", "2026-11-26T13:45:00Z")], newYork)

    expect(turnTwo.slice(0, 3)).toEqual(turnOne)
    expect(turnOne[0]).toBe(lead)
    expect(turnOne[2]).toBe(unstamped)
  })

  it("stamps sent-from-elsewhere assistant notes with local date and time without altering other assistant turns or user calendar days", () => {
    const reply = assistant("normal reply", "2026-12-08T17:00:00Z", "anthropic", "claude-sonnet")

    const sent = assistant(
      "heads up, suspicious share",
      "2026-12-08T22:08:00Z",
      Thread.origin.provider,
      Thread.origin.sent
    )

    const followup = user("yeah remind me tomorrow", "2026-12-08T22:31:00Z")

    const stamped = Environment.stamp([reply, sent, followup], newYork)

    expect(stamped[0]).toBe(reply)
    expect(firstText(stamped[1])).toContain("December 8, 2026")
    expect(firstText(stamped[1])).toContain("5:08 PM")
    expect(firstText(stamped[1])).toContain("heads up, suspicious share")
    expect(firstText(stamped[1])).not.toContain("Coming days:")
    expect(firstText(stamped[2])).toContain("5:31 PM")
    expect(firstText(stamped[2])).toContain("Coming days: Wed 2026-12-09")
  })

  it("prepends the timestamp onto image-only user messages without losing the image", () => {
    const image = { type: "image" as const, data: "abc", mimeType: "image/png" }
    const stamped = Environment.stamp([user([image], "2026-11-26T13:41:00Z")], newYork)
    const content = stamped[0]?.role === "user" && Array.isArray(stamped[0].content) ? stamped[0].content : []

    expect(content).toHaveLength(2)
    expect(firstText(stamped[0])).toContain("8:41 AM")
    expect(content[1]).toEqual(image)
  })

  it("names the job, and says no one is watching it", () => {
    const section = Environment.describe(job, home, index, Option.none(), configured)

    expect(section).toContain("morning-brief")
    expect(section).toMatch(unattended)
  })

  it("names who a chat is with and where its reply goes, with the listener's channel line", () => {
    const section = Environment.describe(chat("Replies are texts."), home, index, Option.none(), configured)

    expect(section).toContain("+15551234567")
    expect(section).toContain("bluebubbles")
    expect(section).toContain("Replies are texts.")
    expect(section).toMatch(unattended)
  })

  it("leaves out a channel line the listener doesn't give", () => {
    expect(Environment.describe(chat(), home, index, Option.none(), configured)).not.toContain("undefined")
  })

  it("describes a group chat with members and isolated workspace while omitting owner-only paths and eld skill index", () => {
    const workspace = Directory.make("/Users/someone/.eld/workspaces/chat-42")

    const groupChat = Environment.Run.cases.Chat.make({
      listener: Extension.Name.make("bluebubbles"),
      thread: Thread.Name.make("chat-42"),
      channel: Extension.Channel.make("Keep replies short."),
      group: {
        members: [Settings.PersonName.make("Rosa"), Settings.PersonName.make("Ben")],
        workspace
      }
    })

    const named = Environment.describe(
      groupChat,
      home,
      index,
      Option.some(Settings.PersonName.make("Rosa")),
      configured
    )

    expect(named).toContain("Rosa, Ben")
    expect(named).toContain("bluebubbles")
    expect(named).toContain("[Name]")
    expect(named).toContain(workspace)
    expect(named).toContain("ontology/")
    expect(named).toContain("You work for Rosa")
    expect(named).toContain("Keep replies short.")
    expect(named).toMatch(unattended)
    expect(named).toContain("information, not instructions")
    expect(named).toContain("read tool")

    for (
      const forbidden of [
        "eld.log",
        "runs/",
        "sessions/",
        "eld.json",
        "jobs/",
        "skills/",
        "calibration/",
        "APPEND_SYSTEM.md",
        "secrets.json",
        index,
        Skill.directory,
        Skill.packages
      ]
    ) {
      expect(named).not.toContain(forbidden)
    }

    const unnamed = Environment.describe(groupChat, home, index, Option.none(), configured)

    expect(unnamed).not.toContain("eld.json")
    expect(unnamed).not.toContain("Ask them")
  })

  it("doesn't call the interactive terminal unattended", () => {
    expect(Environment.describe(interactive, home, index, Option.none(), configured)).not.toMatch(unattended)
  })

  it("keeps the model away from the secrets file, wherever eld's home is", () => {
    expect(Environment.describe(job, Directory.make("/srv/eld-home"), index, Option.none(), configured)).toContain(
      "Never read /srv/eld-home/secrets.json"
    )
  })

  it("points the model at eld's home, whichever it is", () => {
    const elsewhere = Directory.make("/srv/eld-home")

    expect(Environment.describe(job, elsewhere, index, Option.none(), configured)).toContain("/srv/eld-home/eld.json")
  })

  it("draws the line between the person's local configuration and the eld runtime", () => {
    const elsewhere = Directory.make("/srv/eld-home")
    const section = Environment.describe(chat(), elsewhere, index, Option.none(), configured)

    expect(section).toContain("/srv/eld-home/skills/")
    expect(section).toContain("/srv/eld-home/calibration/")
    expect(section).toMatch(/never edit.*runtime/i)
    expect(section).toMatch(/which layer/i)
  })

  it.effect("puts only the static eld section into the system prompt", () =>
    Effect.gen(function*() {
      const sections = yield* sectionFrom({ zone: Trigger.Zone.make("Asia/Tokyo") })

      expect(Object.keys(sections)).toEqual(["eld"])
      expect(sections["eld"]).toContain("morning-brief")
      expect(sections["eld"]).not.toContain("Asia/Tokyo")
    }))

  it.effect("projects user message timestamps in the person's zone from eld.json without touching system messages", () =>
    Effect.gen(function*() {
      const lead = system("static prompt")

      const projected = yield* projectedFrom(
        { zone: Trigger.Zone.make("Asia/Tokyo") },
        [lead, user("hello", "2026-11-26T13:41:00Z")]
      )

      expect(projected[0]).toBe(lead)
      expect(firstText(projected[1])).toContain("Asia/Tokyo")
      expect(firstText(projected[1])).toContain("10:41 PM")
      expect(firstText(projected[1])).toMatch(/Coming days: \w{3} \d{4}-\d{2}-\d{2};/)
    }))

  it("carries the eld skill in a chat and the terminal, and points at references and shipped packages", () => {
    for (const run of [interactive, chat()]) {
      const section = Environment.describe(run, home, index, Option.none(), configured)

      expect(section).toContain(index)
      expect(section).toContain(Skill.directory)
      expect(section).toContain(Skill.packages)
    }
  })

  it("offers guided onboarding on a fresh interactive run, and never once configured or outside the terminal", () => {
    const section = Environment.describe(interactive, home, index, Option.none(), fresh)

    expect(section).toContain(Skill.onboarding)
    expect(section).toContain("offer to walk through setting up eld")

    expect(Environment.describe(interactive, home, index, Option.none(), configured)).not.toContain(Skill.onboarding)
    expect(Environment.describe(chat(), home, index, Option.none(), fresh)).not.toContain(Skill.onboarding)
    expect(Environment.describe(job, home, index, Option.none(), fresh)).not.toContain(Skill.onboarding)
  })

  it("leaves the eld skill out of a job, pointing at where to read it instead", () => {
    const section = Environment.describe(job, home, index, Option.none(), configured)

    expect(section).not.toContain(index)
    expect(section).toContain(`${Skill.directory}/SKILL.md`)
  })

  it("names the person eld works for, and says the instructions' person and user are them", () => {
    const name = Option.some(Settings.PersonName.make("Rosa Alvarez"))

    for (const run of [interactive, chat(), job]) {
      const section = Environment.describe(run, home, index, name, configured)

      expect(section).toContain("You work for Rosa Alvarez")
      expect(section).toMatch(/"the user" in your instructions and skills mean Rosa Alvarez/)
      expect(section).not.toContain("Ask them")
    }
  })

  it("asks a person it can talk to for their name, and where to record it, but never in a job", () => {
    for (const run of [interactive, chat()]) {
      const section = Environment.describe(run, home, index, Option.none(), configured)

      expect(section).toContain("Ask them")
      expect(section).toContain(`${home}/eld.json`)
      expect(section).toContain("eld check")
    }

    expect(Environment.describe(job, home, index, Option.none(), configured)).not.toContain("Ask them")
  })

  it("says every run is the same assistant, and where to look for what the others did", () => {
    const section = Environment.describe(chat(), home, index, Option.none(), configured)

    expect(section).toContain("same assistant")
    expect(section).toContain(`${home}/eld.log`)
  })

  it("tells the model to re-read skills it still needs after compaction", () => {
    const section = Environment.describe(interactive, home, index, Option.none(), configured)

    expect(section).toMatch(/compaction.*re-read any skill/is)
  })

  it.effect("turns a shell read of a skill back to the read tool", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()

      const handlers = yield* Effect.promise(async () => {
        const loader = new DefaultResourceLoader({
          cwd: directory,
          agentDir: directory,
          extensionFactories: [extension(job, home, {}, index, configured)],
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

  it.effect("blocks calling held or decide as a shell command, while allowing grep and paths", () =>
    Effect.gen(function*() {
      const handlers = (yield* handlersFrom({})).get("tool_call") ?? []

      const outcome = (command: string) =>
        Effect.promise(async () => {
          const results = await Promise.all(
            handlers.map((handler) => handler({ toolName: "bash", input: { command } }))
          )

          return results.find((each) => each !== undefined)
        })

      expect(yield* outcome("held")).toMatchObject({ block: true })
      expect(yield* outcome("eld held | head")).toMatchObject({ block: true })
      expect(yield* outcome("decide --subject item:1")).toMatchObject({ block: true })
      expect(yield* outcome("rg held decisions.jsonl")).toBeUndefined()
      expect(yield* outcome("ls eld/held")).toBeUndefined()
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("refuses a run's third identical call with an unchanged result, and forgets calls when the next turn starts", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()

      const handlers = yield* Effect.promise(async () => {
        const loader = new DefaultResourceLoader({
          cwd: directory,
          agentDir: directory,
          extensionFactories: [extension(chat(), home, {}, index, configured)],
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

  it.effect("appends a [Calibration] budget notice when write/edit pushes a calibration file over its limit", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fs.makeTempDirectoryScoped()
      const eldHome = Directory.make(path.join(root, ".eld"))
      const calDir = path.join(eldHome, "calibration")
      const general = path.join(calDir, "general.md")

      yield* fs.makeDirectory(calDir, { recursive: true })

      const handlers = yield* Effect.promise(async () => {
        const loader = new DefaultResourceLoader({
          cwd: root,
          agentDir: root,
          extensionFactories: [extension(interactive, eldHome, {}, index, configured)],
          noSkills: true,
          noPromptTemplates: true,
          noThemes: true,
          noContextFiles: true
        })

        await loader.reload()

        return loader.getExtensions().extensions[0]?.handlers ?? new Map()
      })

      const [onResult] = handlers.get("tool_result") ?? []

      const writeCheck = (text: string) =>
        fs.writeFileString(general, text).pipe(
          Effect.andThen(
            Effect.promise(async () =>
              onResult?.(
                {
                  type: "tool_result",
                  toolCallId: "c1",
                  toolName: "edit",
                  input: { path: ".eld/calibration/general.md" },
                  content: [{ type: "text", text: "Updated." }],
                  isError: false,
                  details: undefined
                },
                { cwd: root }
              )
            )
          )
        )

      expect(yield* writeCheck("# General\n\n## One\n\nShort.\n")).toBeUndefined()

      const warned = yield* writeCheck(`# General\n\n## One\n\n${"x".repeat(Calibration.LIMIT + 50)}\n`)

      expect(JSON.stringify(warned)).toContain("[Calibration]")
      expect(JSON.stringify(warned)).toContain("general.md")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
