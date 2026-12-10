import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Option, Path, Result } from "effect"
import { Extension, Job, Settings, Time } from "eld"
import { Home } from "eld/Home"
import * as Inspect from "eld/Inspect/Inspect"
import * as InspectFiles from "eld/Inspect/InspectFiles"
import * as Declaration from "eld/Package/Declaration"
import { Directory, File } from "eld/Paths"
import * as Calibration from "eld/Signal/Calibration"
import * as Kind from "eld/Signal/Kind"
import * as Skill from "eld/Skill"
import { fileURLToPath } from "node:url"
import { account } from "../Backup/account.ts"

const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url))

interface JobInput {
  readonly cron?: string
  readonly every?: number
  readonly on?: ReadonlyArray<string>
  readonly session?: string
  readonly fresh?: boolean
}

const jobFrom = (name: string, frontmatter: JobInput): Job.Job =>
  Result.getOrThrow(Job.fromFile(`${name}.md`, frontmatter, "Do the work."))

describe("Inspect", () => {
  const home = Directory.make("/Users/rosa/.eld")

  const pkg: Declaration.Package = {
    name: Declaration.Package.fields.name.make("@example/tasks"),
    directory: Directory.make("/opt/eld/packages/tasks")
  }

  it("distinguishes paths inside eld's home from sibling prefixes and parent paths", () => {
    expect(Inspect.within(home, Inspect.Location.make("/Users/rosa/.eld/skills/mail"))).toBe(true)
    expect(Inspect.within(home, Inspect.Location.make("/Users/rosa/.eld/..notes"))).toBe(true)
    expect(Inspect.within(home, Inspect.Location.make("/Users/rosa/.eld-other/skills/mail"))).toBe(false)
    expect(Inspect.within(home, Inspect.Location.make("/Users/rosa/other"))).toBe(false)
  })

  it("classifies paths inside eld's home as local even when an enclosing package exists", () => {
    const local = Inspect.classify(home, Inspect.Location.make("/Users/rosa/.eld/skills/custom"), Option.some(pkg))

    const runtime = Inspect.classify(
      home,
      Inspect.Location.make("/opt/eld/packages/tasks/skills/tasks"),
      Option.some(pkg)
    )

    const unpackaged = Inspect.classify(home, Inspect.Location.make("/usr/local/share/tool.ts"), Option.none())

    expect(local.layer).toEqual(Inspect.Layer.cases.Local.make({}))
    expect(runtime.layer).toEqual(Inspect.Layer.cases.Runtime.make({ package: pkg }))
    expect(unpackaged.layer).toEqual(Inspect.Layer.cases.Runtime.make({ package: undefined }))
  })

  it("collects unique sorted signal kinds only from signal-triggered jobs", () => {
    const jobs = [
      jobFrom("brief", { cron: "0 8 * * *" }),
      jobFrom("poll", { every: 15 }),
      jobFrom("wake-a", { on: ["tasks/due", "eld/held"] }),
      jobFrom("wake-b", { on: ["tasks/due", "google/mail"] })
    ]

    expect(Inspect.signalKinds(jobs)).toEqual(["eld/held", "google/mail", "tasks/due"])
  })

  it("collects unique runtime packages sorted by name, skipping local and unpackaged entries", () => {
    const beta: Declaration.Package = {
      name: Declaration.Package.fields.name.make("@example/beta"),
      directory: Directory.make("/opt/eld/packages/beta")
    }

    const alpha: Declaration.Package = {
      name: Declaration.Package.fields.name.make("@example/alpha"),
      directory: Directory.make("/opt/eld/packages/alpha")
    }

    const resources = [
      Inspect.classify(home, Inspect.Location.make("/opt/eld/packages/beta/src/a.ts"), Option.some(beta)),
      Inspect.classify(home, Inspect.Location.make("/opt/eld/packages/alpha/src/a.ts"), Option.some(alpha)),
      Inspect.classify(home, Inspect.Location.make("/opt/eld/packages/beta/skills/b"), Option.some(beta)),
      Inspect.classify(home, Inspect.Location.make("/Users/rosa/.eld/skills/local"), Option.none()),
      Inspect.classify(home, Inspect.Location.make("/usr/local/ext.ts"), Option.none())
    ]

    expect(Inspect.packagesOf(resources)).toEqual([alpha, beta])
  })

  it("formats a session separating runtime resources and signal guides from local config and calibration", () => {
    const report: Inspect.Session = {
      name: Job.SessionName.make("proactive"),
      configured: Inspect.Configured.make(true),
      home,
      config: { file: File.make("/Users/rosa/.eld/eld.json"), present: Inspect.Present.make(true) },
      soul: { file: File.make("/Users/rosa/.pi/agent/APPEND_SYSTEM.md"), present: Inspect.Present.make(false) },
      skill: Directory.make("/opt/eld/packages/eld/skills/eld"),
      settings: {
        extensions: [],
        skills: [],
        mcp: Settings.Mcp.make(true),
        model: Settings.ModelName.make("openai/gpt-6"),
        thinking: "high",
        tools: [Settings.ToolName.make("read"), Settings.ToolName.make("send_message")],
        compactAfterIdle: Time.Minutes.make(30)
      },
      extensions: [
        Inspect.classify(home, Inspect.Location.make("/opt/eld/packages/tasks/src/reminders.ts"), Option.some(pkg)),
        Inspect.classify(home, Inspect.Location.make("/Users/rosa/.eld/extensions/local.ts"), Option.none())
      ],
      skills: [
        Inspect.classify(home, Inspect.Location.make("/opt/eld/packages/tasks/skills/tasks"), Option.some(pkg)),
        Inspect.classify(home, Inspect.Location.make("/Users/rosa/.eld/skills/triage"), Option.none())
      ],
      workers: [],
      jobs: [jobFrom("wake", { on: ["tasks/due"], session: "proactive", fresh: true })],
      calibration: {
        general: {
          file: File.make("/Users/rosa/.eld/calibration/general.md"),
          written: Calibration.Written.make(true)
        },
        kinds: [{
          kind: Kind.Kind.make("tasks/due"),
          guide: File.make("/opt/eld/packages/tasks/signals/due.md"),
          notes: {
            file: File.make("/Users/rosa/.eld/calibration/tasks/due.md"),
            written: Calibration.Written.make(false)
          }
        }]
      }
    }

    const rendered = Inspect.formatSession(report)
    const [runtimePart, localPart] = rendered.split("Local config (yours):")

    expect(rendered).toContain("Session: proactive (openai/gpt-6, thinking: high)")
    expect(runtimePart).toContain("@example/tasks")
    expect(runtimePart).toContain("/opt/eld/packages/tasks/src/reminders.ts")
    expect(runtimePart).toContain("/opt/eld/packages/tasks/skills/tasks")
    expect(runtimePart).toContain("/opt/eld/packages/tasks/signals/due.md")
    expect(runtimePart).not.toContain("/Users/rosa/.eld/skills/triage")
    expect(localPart).toContain("/Users/rosa/.eld/eld.json (sessions.proactive)")
    expect(localPart).toContain("/Users/rosa/.pi/agent/APPEND_SYSTEM.md (not written yet)")
    expect(localPart).toContain("read, send_message")
    expect(localPart).toContain("enabled")
    expect(localPart).toContain("30 minutes")
    expect(localPart).toContain("/Users/rosa/.eld/extensions/local.ts")
    expect(localPart).toContain("/Users/rosa/.eld/skills/triage")
    expect(localPart).toContain("on: tasks/due; fresh")
    expect(localPart).toContain("/Users/rosa/.eld/calibration/tasks/due.md (not written yet)")
  })

  it("formats overview package modules with session and groupSession when configured", () => {
    const overview: Inspect.Overview = {
      home,
      agentDir: Directory.make("/Users/rosa/.pi/agent"),
      config: { file: File.make("/Users/rosa/.eld/eld.json"), present: Inspect.Present.make(true) },
      person: {},
      soul: { file: File.make("/Users/rosa/.pi/agent/APPEND_SYSTEM.md"), present: Inspect.Present.make(false) },
      models: { file: File.make("/Users/rosa/.pi/agent/models.json"), present: Inspect.Present.make(false) },
      mcp: { file: File.make("/Users/rosa/.pi/agent/mcp.json"), present: Inspect.Present.make(true) },
      skill: Directory.make("/opt/eld/packages/eld/skills/eld"),
      workers: [
        {
          name: Extension.Name.make("tasks"),
          resource: Inspect.classify(
            home,
            Inspect.Location.make("/opt/eld/packages/tasks/src/listener.ts"),
            Option.some(pkg)
          ),
          session: Job.SessionName.make("imessage"),
          groupSession: Job.SessionName.make("imessage-group")
        },
        {
          name: Extension.Name.make("local"),
          resource: Inspect.classify(
            home,
            Inspect.Location.make("/Users/rosa/.eld/extensions/local.ts"),
            Option.none()
          ),
          session: Job.SessionName.make("direct")
        }
      ],
      packages: [pkg],
      guides: [],
      sessions: [],
      jobs: [],
      calibration: []
    }

    const rendered = Inspect.formatOverview(overview)

    expect(rendered).toContain("-> session: imessage, groups: imessage-group")
    expect(rendered).toContain("-> session: direct")
    expect(rendered).not.toContain("-> session: direct, groups:")
    expect(rendered).toContain("/Users/rosa/.pi/agent/mcp.json")
  })

  it("formats UnknownSession with configured session names", () => {
    const error = new Inspect.UnknownSession({
      session: Job.SessionName.make("ghost"),
      available: [Job.SessionName.make("main"), Job.SessionName.make("proactive")]
    })

    expect(error.message).toContain("ghost")
    expect(error.message).toContain("main, proactive")
  })
})

describe("InspectFiles", () => {
  it.effect("separates package runtime items from local files in overview and session views", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const home = yield* account()
      const agentDir = Directory.make(yield* fs.makeTempDirectoryScoped())
      const localSkill = path.join(home.root, "skills", "triage")
      const pkgSkill = fixture("signals-package/skills/tasks")

      yield* fs.makeDirectory(localSkill, { recursive: true })
      yield* fs.makeDirectory(home.jobs, { recursive: true })
      yield* fs.makeDirectory(path.join(home.calibration, "tasks"), { recursive: true })
      yield* fs.writeFileString(path.join(agentDir, "APPEND_SYSTEM.md"), "Keep it brief.\n")
      yield* fs.writeFileString(path.join(home.calibration, "general.md"), "No promos.\n")
      yield* fs.writeFileString(path.join(home.calibration, "tasks", "due.md"), "Mornings only.\n")
      yield* fs.writeFileString(
        path.join(home.jobs, "wake.md"),
        "---\non: [tasks/due, eld/held]\nsession: proactive\n---\nDecide.\n"
      )
      yield* fs.writeFileString(
        home.settings,
        JSON.stringify({
          person: { name: "Rosa Alvarez", zone: "America/New_York" },
          sessions: {
            proactive: {
              skills: [pkgSkill, "skills/triage"],
              model: "openai/gpt-6"
            }
          }
        })
      )

      const overview = yield* InspectFiles.overview(agentDir).pipe(Effect.provideService(Home, home))

      expect(overview.config.present).toBe(true)
      expect(overview.soul.present).toBe(true)
      expect(overview.models.present).toBe(false)
      expect(overview.packages).toEqual([{ name: "@example/tasks", directory: fixture("signals-package") }])
      expect(overview.guides.map((guide) => guide.kind)).toContain("tasks/due")
      expect(overview.guides.map((guide) => guide.kind)).toContain("eld/held")
      expect(overview.sessions.map((each) => [each.name, each.configured])).toEqual([
        ["main", false],
        ["proactive", true]
      ])
      expect(overview.calibration).toEqual([
        path.join(home.calibration, "general.md"),
        path.join(home.calibration, "tasks", "due.md")
      ])

      const renderedOverview = Inspect.formatOverview(overview)

      expect(renderedOverview).toContain("person: Rosa Alvarez, zone: America/New_York")
      expect(renderedOverview).toContain(Skill.directory)
      expect(renderedOverview).toContain("@example/tasks")

      const session = yield* InspectFiles.session(Job.SessionName.make("proactive"), agentDir).pipe(
        Effect.provideService(Home, home)
      )

      expect(session.skills).toEqual([
        {
          path: pkgSkill,
          layer: Inspect.Layer.cases.Runtime.make({
            package: {
              name: Declaration.Package.fields.name.make("@example/tasks"),
              directory: Directory.make(fixture("signals-package"))
            }
          })
        },
        {
          path: localSkill,
          layer: Inspect.Layer.cases.Local.make({})
        }
      ])
      expect(session.calibration?.kinds.map((entry) => [entry.kind, entry.guide !== undefined, entry.notes.written]))
        .toEqual([
          ["eld/held", true, false],
          ["tasks/due", true, true]
        ])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("allows inspecting main even when eld.json doesn't exist, and rejects unknown sessions", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const home = yield* account()
      const agentDir = Directory.make(yield* fs.makeTempDirectoryScoped())

      const main = yield* InspectFiles.session(Job.main, agentDir).pipe(Effect.provideService(Home, home))

      expect(main.configured).toBe(false)
      expect(main.config.present).toBe(false)
      expect(main.soul.present).toBe(false)
      expect(main.calibration).toBeUndefined()

      const missing = yield* InspectFiles.session(Job.SessionName.make("ghost"), agentDir).pipe(
        Effect.provideService(Home, home),
        Effect.flip
      )

      expect(missing._tag).toBe("UnknownSession")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("includes a package module in both its session and its groupSession views and resolves extends", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const home = yield* account()
      const agentDir = Directory.make(yield* fs.makeTempDirectoryScoped())
      const listenerPath = fixture("RecordingExtension.ts")
      const pkgSkill = fixture("signals-package/skills/tasks")

      yield* fs.makeDirectory(home.root, { recursive: true })
      yield* fs.writeFileString(
        home.settings,
        JSON.stringify({
          sessions: {
            main: { skills: [pkgSkill] },
            imessage: { extends: "main" },
            "imessage-group": {},
            other: {}
          },
          packages: {
            recording: { module: listenerPath, session: "imessage", groupSession: "imessage-group", config: {} }
          }
        })
      )

      const overview = yield* InspectFiles.overview(agentDir).pipe(Effect.provideService(Home, home))

      expect(overview.workers[0]?.session).toBe("imessage")
      expect(overview.workers[0]?.groupSession).toBe("imessage-group")
      expect(Inspect.formatOverview(overview)).toContain("-> session: imessage, groups: imessage-group")

      const direct = yield* InspectFiles.session(Job.SessionName.make("imessage"), agentDir).pipe(
        Effect.provideService(Home, home)
      )

      const group = yield* InspectFiles.session(Job.SessionName.make("imessage-group"), agentDir).pipe(
        Effect.provideService(Home, home)
      )

      const other = yield* InspectFiles.session(Job.SessionName.make("other"), agentDir).pipe(
        Effect.provideService(Home, home)
      )

      expect(direct.workers.map((each) => each.path)).toEqual([listenerPath])
      expect(direct.skills.map((each) => each.path)).toEqual([pkgSkill])
      expect(group.workers.map((each) => each.path)).toEqual([listenerPath])
      expect(other.workers).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
