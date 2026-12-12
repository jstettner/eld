import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { DateTime, Effect, FileSystem, Option, Path } from "effect"
import { Job, Settings, Time } from "eld"
import * as Decision from "eld/Decision/Decision"
import * as Environment from "eld/Environment/Environment"
import { Home } from "eld/Home"
import { Directory, File } from "eld/Paths"
import * as Calibration from "eld/Signal/Calibration"
import * as CalibrationFiles from "eld/Signal/CalibrationFiles"
import * as Kind from "eld/Signal/Kind"
import * as Signal from "eld/Signal/Signal"
import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { account } from "../account.ts"

const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url))

const signal = (kind: string, id = "a"): Signal.Signal => ({
  id: Signal.Id.make(`1-${id}`),
  kind: Kind.Kind.make(kind),
  at: Time.EpochMillis.make(0)
})

const settings: Settings.Settings = {
  ...Settings.empty,
  sessions: {
    [Job.SessionName.make("proactive")]: {
      extensions: [],
      skills: [Settings.ResourcePath.make(fixture("signals-package/skills/tasks"))]
    }
  }
}

describe("CalibrationFiles.find", () => {
  it.effect("points to the guide eld ships for its own kinds", () =>
    Effect.gen(function*() {
      const home = yield* account()

      const found = yield* CalibrationFiles.find(Settings.empty, [signal("eld/held")]).pipe(
        Effect.provideService(Home, home)
      )

      expect(found.kinds.map((each) => each.guide)).toEqual([fixture("../../signals/held.md")])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("points to a kind's guide from its own package, and to the person's notes, written or not", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const home = yield* account()

      yield* fs.makeDirectory(path.join(home.calibration, "tasks"), { recursive: true })
      yield* fs.writeFileString(path.join(home.calibration, "tasks", "due.md"), "Mornings only.\n")

      const found = yield* CalibrationFiles.find(settings, [
        signal("tasks/due", "a"),
        signal("mail/arrived", "b"),
        signal("tasks/due", "c")
      ]).pipe(
        Effect.provideService(Home, home)
      )

      expect(found).toEqual({
        general: { file: path.join(home.calibration, "general.md"), written: false },
        kinds: [
          {
            kind: "tasks/due",
            guide: fixture("signals-package/signals/due.md"),
            notes: { file: path.join(home.calibration, "tasks", "due.md"), written: true, chars: 15 }
          },
          {
            kind: "mail/arrived",
            guide: undefined,
            notes: { file: path.join(home.calibration, "mail", "arrived.md"), written: false }
          }
        ]
      })
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})

const file = (name: string) => File.make(`/calibration/${name}`)

describe("Calibration.prompt", () => {
  const base = Job.Prompt.make("Decide.")
  const utc = DateTime.zoneMakeNamedUnsafe("UTC")
  const newYork = DateTime.zoneMakeNamedUnsafe("America/New_York")

  const calibration: Calibration.Calibration = {
    general: { file: file("general.md"), written: Calibration.Written.make(true) },
    kinds: [{
      kind: Kind.Kind.make("tasks/due"),
      guide: File.make("/tasks/signals/due.md"),
      notes: { file: file("tasks/due.md"), written: Calibration.Written.make(false) }
    }]
  }

  it("leaves a run that nothing woke as it is", () => {
    expect(Calibration.prompt(base, [], calibration, [], utc)).toBe(base)
  })

  it("says what woke the run and where its calibration is", () => {
    const woke = { ...signal("tasks/due"), data: { path: "tasks/a.md" } }
    const prompt = Calibration.prompt(base, [woke], calibration, [], utc)

    expect(prompt.startsWith(base)).toBe(true)
    expect(prompt).toContain("tasks/due")
    expect(prompt).toContain(JSON.stringify(woke.data))
    expect(prompt).toContain("/tasks/signals/due.md")
    expect(prompt).toContain("/calibration/tasks/due.md (not written yet)")
    expect(prompt).not.toContain("/calibration/general.md (not written yet)")
  })

  it("lists the proactive reference first among the files to read, by a path that exists", () => {
    const prompt = Calibration.prompt(base, [signal("tasks/due")], calibration, [], utc)
    const listed = prompt.split("## Calibration")[1]?.split("\n").filter((line) => line.startsWith("- ")) ?? []
    const named = /proactive reference (\S+)$/.exec(listed[0] ?? "")?.[1] ?? ""

    expect(existsSync(named)).toBe(true)
  })

  const subject = Signal.Subject.make("vault:tasks/a.md")

  it("says a subject nothing has been decided about has no decision yet", () => {
    const prompt = Calibration.prompt(base, [{ ...signal("tasks/due"), subject }], calibration, [], utc)

    expect(prompt).toContain("about vault:tasks/a.md (no decision yet)")
    expect(prompt).toContain("decide tool")
  })

  it("shows the last decision about a subject and signal times in the person's time zone", () => {
    const decidedAt = (iso: string, disposition: Decision.Disposition) =>
      Decision.Entry.cases.Decided.make({
        subject,
        at: Time.EpochMillis.make(Date.parse(iso)),
        disposition,
        by: Environment.Run.cases.Job.make({ job: Job.Name.make("proactive") })
      })

    const prompt = Calibration.prompt(
      base,
      [{ ...signal("tasks/due"), at: Time.EpochMillis.make(Date.parse("2026-12-11T15:01:00Z")), subject }],
      calibration,
      [
        decidedAt("2026-12-11T14:58:00Z", Decision.Disposition.cases.Told.make({})),
        decidedAt("2026-12-11T14:00:00Z", Decision.Disposition.cases.Silent.make({}))
      ],
      newYork
    )

    expect(prompt).toContain("Fri, Dec 11, 2026")
    expect(prompt).toContain("10:01 AM EST")
    expect(prompt).toContain("last decision: told them, at")
    expect(prompt).toContain("9:58 AM EST by the job proactive")
    expect(prompt).not.toContain("2026-12-11T15:01")
  })

  it("doesn't mention decisions when no signal has a subject", () => {
    expect(Calibration.prompt(base, [signal("tasks/due")], calibration, [], utc)).not.toContain("decide tool")
  })

  it("notes when a written calibration file exceeds the character limit", () => {
    const oversized: Calibration.Calibration = {
      general: {
        file: file("general.md"),
        written: Calibration.Written.make(true),
        chars: Calibration.Chars.make(Calibration.LIMIT + 250)
      },
      kinds: calibration.kinds
    }

    const prompt = Calibration.prompt(base, [signal("tasks/due")], oversized, [], utc)

    expect(prompt).toContain("4,250/4,000 chars")
    expect(prompt).toContain("merge/trim")
  })
})

describe("Calibration.audit", () => {
  const dir = Directory.make("/calibration")

  it("stays quiet within budget and warns when a calibration file grows past its limit", () => {
    const concise = Calibration.NoteText.make("# Reminders\n\n## One\n\nShort example.\n")

    const bloated = Calibration.NoteText.make(
      `# Mail\n\n## One\n\n${"x".repeat(Calibration.LIMIT)}\n\n## Two\n\nMore.\n`
    )

    expect(Calibration.audit(file("ontology/remind.md"), concise, dir)).toEqual(Option.none())

    const notice = Option.getOrElse(Calibration.audit(file("google/mail.md"), bloated, dir), () => "")

    expect(notice).toContain("google/mail.md")
    expect(notice).toContain("2 examples")
  })

  it.effect("collects notices across all over-budget calibration files", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const home = yield* account()

      yield* fs.makeDirectory(path.join(home.calibration, "google"), { recursive: true })
      yield* fs.writeFileString(path.join(home.calibration, "general.md"), "# General\n\nShort.\n")
      yield* fs.writeFileString(
        path.join(home.calibration, "google", "mail.md"),
        `# Mail\n\n## A\n\n${"a".repeat(Calibration.LIMIT + 10)}\n`
      )

      const found = yield* CalibrationFiles.notices().pipe(Effect.provideService(Home, home))

      expect(found).toHaveLength(1)
      expect(found[0]).toContain("google/mail.md")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
