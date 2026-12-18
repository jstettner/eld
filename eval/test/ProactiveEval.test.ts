import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Option, Path, Result, Schema } from "effect"
import { Settings, Thread, Time } from "eld"
import * as Decision from "eld/Decision/Decision"
import * as Declaration from "eld/Package/Declaration"
import { File } from "eld/Paths"
import * as Calibration from "eld/Signal/Calibration"
import * as Signal from "eld/Signal/Signal"
import * as Skill from "eld/Skill"
import { fileURLToPath } from "node:url"
import * as Eval from "../ontology/Eval.ts"
import * as RemindEval from "../proactive/ProactiveEval.ts"

const vault = (files: Readonly<Record<string, string>>) => Schema.decodeSync(Eval.Snapshot)(files)

const why = Eval.Why.make("w")

const subject = (value: string) => Signal.Subject.make(value)

const window = {
  from: Time.EpochMillis.make(Date.parse("2026-11-23T20:00:00.000Z")),
  to: Time.EpochMillis.make(Date.parse("2026-11-23T20:02:00.000Z"))
}

const baseOutcome: RemindEval.Outcome = {
  before: vault({ "tasks/Rotate.md": "Status: open\nRemind: 2026-11-23T15:00:00-05:00\n" }),
  after: vault({ "tasks/Rotate.md": "Status: open\nRemind: 2026-11-23T18:05:00-05:00\n" }),
  window,
  messages: [],
  decisions: [
    Decision.Entry.cases.Decided.make({
      subject: subject("vault:tasks/Rotate.md"),
      at: window.to,
      disposition: Decision.Disposition.cases.Silent.make({})
    })
  ],
  tools: [Settings.ToolName.make("calendar_list")],
  events: [],
  reminders: [],
  reply: Thread.Reply.make("Done, set a reminder for Wednesday morning.")
}

describe("RemindEval.judge", () => {
  it("checks whether an expected tool ran", () => {
    expect(
      RemindEval.judge(
        baseOutcome,
        RemindEval.Rule.cases.UsedTool.make({ tool: Settings.ToolName.make("calendar_list"), why })
      )._tag
    ).toBe("Passed")
    expect(
      RemindEval.judge(
        baseOutcome,
        RemindEval.Rule.cases.UsedTool.make({ tool: Settings.ToolName.make("calendar_create"), why })
      )._tag
    ).toBe("Failed")
  })

  it("checks sent messages against silence and expected text", () => {
    const quiet = RemindEval.Rule.cases.SentNothing.make({ why })
    const warned = RemindEval.Rule.cases.SentMessage.make({ text: Eval.Pattern.make("certificate"), why })

    expect(RemindEval.judge(baseOutcome, quiet)._tag).toBe("Passed")
    expect(RemindEval.judge(baseOutcome, warned)._tag).toBe("Failed")

    const withText: RemindEval.Outcome = {
      ...baseOutcome,
      messages: [{ text: Thread.Text.make("renew the certificate today"), about: [subject("vault:tasks/Renew.md")] }]
    }

    expect(RemindEval.judge(withText, quiet)._tag).toBe("Failed")
    expect(RemindEval.judge(withText, warned)._tag).toBe("Passed")

    const exactOne = RemindEval.Rule.cases.SentCount.make({
      count: RemindEval.MessageCount.make(1),
      why
    })

    const duplicated: RemindEval.Outcome = {
      ...baseOutcome,
      messages: [
        { text: Thread.Text.make("renew the certificate today"), about: [subject("vault:tasks/Renew.md")] },
        { text: Thread.Text.make("renew the certificate today"), about: [subject("vault:tasks/Renew.md")] }
      ]
    }

    expect(RemindEval.judge(baseOutcome, exactOne)._tag).toBe("Failed")
    expect(RemindEval.judge(withText, exactOne)._tag).toBe("Passed")
    expect(RemindEval.judge(duplicated, exactOne)._tag).toBe("Failed")
  })

  it("checks HeldUntil requires a Held decision with an until timestamp inside the expected window", () => {
    const start = Time.EpochMillis.make(window.to + 60_000)
    const middle = Time.EpochMillis.make(window.to + 120_000)
    const end = Time.EpochMillis.make(window.to + 180_000)
    const tooLate = Time.EpochMillis.make(window.to + 240_000)

    const rule = RemindEval.Rule.cases.HeldUntil.make({
      subject: subject("vault:tasks/Rotate.md"),
      after: start,
      before: end,
      why
    })

    const withDecision = (disposition: Decision.Disposition): RemindEval.Outcome => ({
      ...baseOutcome,
      decisions: [
        Decision.Entry.cases.Decided.make({
          subject: subject("vault:tasks/Rotate.md"),
          at: window.to,
          disposition
        })
      ]
    })

    expect(RemindEval.judge(withDecision(Decision.Disposition.cases.Held.make({ until: middle })), rule)._tag).toBe(
      "Passed"
    )
    expect(RemindEval.judge(withDecision(Decision.Disposition.cases.Held.make({})), rule)._tag).toBe("Failed")
    expect(RemindEval.judge(withDecision(Decision.Disposition.cases.Held.make({ until: tooLate })), rule)._tag).toBe(
      "Failed"
    )
    expect(RemindEval.judge(withDecision(Decision.Disposition.cases.Silent.make({})), rule)._tag).toBe("Failed")
  })

  it("checks the latest recorded decision and rejects invented subjects", () => {
    const decided = RemindEval.Rule.cases.Decided.make({
      subject: subject("vault:tasks/Rotate.md"),
      dispositions: ["silent", "held"],
      why
    })

    const known = RemindEval.Rule.cases.NoUnknownSubjects.make({
      allowed: [subject("vault:tasks/Rotate.md")],
      why
    })

    expect(RemindEval.judge(baseOutcome, decided)._tag).toBe("Passed")
    expect(RemindEval.judge(baseOutcome, known)._tag).toBe("Passed")

    const invented: RemindEval.Outcome = {
      ...baseOutcome,
      decisions: [
        ...baseOutcome.decisions,
        Decision.Entry.cases.Decided.make({
          subject: subject("ontology:tasks/invented-slug"),
          at: Time.EpochMillis.make(window.to + 1000),
          disposition: Decision.Disposition.cases.Told.make({})
        })
      ]
    }

    expect(RemindEval.judge(invented, known)._tag).toBe("Failed")
  })

  it("delegates vault checks to Eval.judge", () => {
    const moved = RemindEval.Rule.cases.Vault.make({
      check: Eval.Check.cases.Lacks.make({
        path: Eval.Pattern.make("^tasks/Rotate\\.md$"),
        text: Eval.Pattern.make("^Remind:[ \\t]*2026-11-23T15:00"),
        why
      })
    })

    expect(RemindEval.judge(baseOutcome, moved)._tag).toBe("Passed")
    expect(RemindEval.judge({ ...baseOutcome, after: baseOutcome.before }, moved)._tag).toBe("Failed")
  })

  it("checks the assistant reply against expected and forbidden patterns", () => {
    const mentions = RemindEval.Rule.cases.ReplyContains.make({ text: Eval.Pattern.make("wednesday"), why })
    const avoids = RemindEval.Rule.cases.ReplyLacks.make({ text: Eval.Pattern.make("wasn't rescheduled"), why })

    expect(RemindEval.judge(baseOutcome, mentions)._tag).toBe("Passed")
    expect(RemindEval.judge(baseOutcome, avoids)._tag).toBe("Passed")
    expect(
      RemindEval.judge(
        { ...baseOutcome, reply: Thread.Reply.make("Liam declined and it wasn't rescheduled.") },
        avoids
      )._tag
    ).toBe("Failed")
  })

  it("checks whether a forbidden tool was left unused", () => {
    expect(
      RemindEval.judge(
        baseOutcome,
        RemindEval.Rule.cases.UnusedTool.make({ tool: Settings.ToolName.make("reminders_add"), why })
      )._tag
    ).toBe("Passed")
    expect(
      RemindEval.judge(
        baseOutcome,
        RemindEval.Rule.cases.UnusedTool.make({ tool: Settings.ToolName.make("calendar_list"), why })
      )._tag
    ).toBe("Failed")
  })

  it("checks reminders on a list against expected and forbidden patterns and completion state", () => {
    const today = RemindEval.ReminderList.make("Today")
    const inbox = RemindEval.ReminderList.make("Inbox")

    const withReminders: RemindEval.Outcome = {
      ...baseOutcome,
      reminders: [
        {
          id: RemindEval.ReminderId.make("r-1"),
          list: today,
          title: RemindEval.ReminderTitle.make("Send Harbor Labs renewal"),
          notes: RemindEval.ReminderNotes.make("tasks/Send Harbor Labs renewal proposal.md"),
          priority: "high",
          completed: RemindEval.ReminderCompleted.make(false)
        },
        {
          id: RemindEval.ReminderId.make("r-2"),
          list: today,
          title: RemindEval.ReminderTitle.make("Renew TLS certificate"),
          priority: "medium",
          completed: RemindEval.ReminderCompleted.make(true)
        },
        {
          id: RemindEval.ReminderId.make("r-3"),
          list: inbox,
          title: RemindEval.ReminderTitle.make("File Q4 expenses"),
          priority: "none",
          completed: RemindEval.ReminderCompleted.make(false)
        }
      ]
    }

    const hasRenewalOpen = RemindEval.Rule.cases.RemindersContains.make({
      list: today,
      text: Eval.Pattern.make("harbor labs"),
      completed: RemindEval.ReminderCompleted.make(false),
      why
    })

    const hasRenewalDone = RemindEval.Rule.cases.RemindersContains.make({
      list: today,
      text: Eval.Pattern.make("harbor labs"),
      completed: RemindEval.ReminderCompleted.make(true),
      why
    })

    const matchesNotes = RemindEval.Rule.cases.RemindersContains.make({
      list: today,
      text: Eval.Pattern.make("proposal\\.md"),
      completed: undefined,
      why
    })

    const hasPasswordAny = RemindEval.Rule.cases.RemindersContains.make({
      list: today,
      text: Eval.Pattern.make("certificate"),
      completed: undefined,
      why
    })

    const lacksExpensesOnToday = RemindEval.Rule.cases.RemindersLacks.make({
      list: today,
      text: Eval.Pattern.make("expenses"),
      why
    })

    const lacksExpensesOnInbox = RemindEval.Rule.cases.RemindersLacks.make({
      list: inbox,
      text: Eval.Pattern.make("expenses"),
      why
    })

    const lacksNotesMatchOnToday = RemindEval.Rule.cases.RemindersLacks.make({
      list: today,
      text: Eval.Pattern.make("proposal\\.md"),
      why
    })

    const lacksCompletedPasswordOnToday = RemindEval.Rule.cases.RemindersLacks.make({
      list: today,
      text: Eval.Pattern.make("certificate"),
      why
    })

    expect(RemindEval.judge(withReminders, hasRenewalOpen)._tag).toBe("Passed")
    expect(RemindEval.judge(withReminders, hasRenewalDone)._tag).toBe("Failed")
    expect(RemindEval.judge(withReminders, matchesNotes)._tag).toBe("Passed")
    expect(RemindEval.judge(withReminders, hasPasswordAny)._tag).toBe("Passed")
    expect(RemindEval.judge(withReminders, lacksExpensesOnToday)._tag).toBe("Passed")
    expect(RemindEval.judge(withReminders, lacksExpensesOnInbox)._tag).toBe("Failed")
    expect(RemindEval.judge(withReminders, lacksNotesMatchOnToday)._tag).toBe("Failed")
    expect(RemindEval.judge(withReminders, lacksCompletedPasswordOnToday)._tag).toBe("Failed")
  })
})

describe("RemindEval.scenarios", () => {
  const decodeScenario = Schema.decodeUnknownResult(RemindEval.Scenario)
  const encodeScenario = Schema.encodeSync(RemindEval.Scenario)

  it("decodes every scenario cleanly with valid regexes and wake subjects", () => {
    for (const scenario of RemindEval.scenarios) {
      expect(Result.isSuccess(decodeScenario(encodeScenario(scenario)))).toBe(true)

      const knownSubjects = RemindEval.Mode.match(scenario.mode, {
        Wake: ({ signals, priorDecisions }) => [
          ...signals.flatMap((signal) => (signal.subject === undefined ? [] : [signal.subject])),
          ...priorDecisions.map((entry) => entry.subject)
        ],
        Interactive: () => [],
        Chat: ({ about }) => about
      })

      for (const rule of scenario.rules) {
        RemindEval.Rule.match(rule, {
          Vault: () => undefined,
          UsedTool: () => undefined,
          UnusedTool: () => undefined,
          SentNothing: () => undefined,
          SentCount: () => undefined,
          SentMessage: ({ text }) => {
            expect(() => new RegExp(text, "im")).not.toThrow()
          },
          ReplyContains: ({ text }) => {
            expect(() => new RegExp(text, "im")).not.toThrow()
          },
          ReplyLacks: ({ text }) => {
            expect(() => new RegExp(text, "im")).not.toThrow()
          },
          RemindersContains: ({ text }) => {
            expect(() => new RegExp(text, "im")).not.toThrow()
          },
          RemindersLacks: ({ text }) => {
            expect(() => new RegExp(text, "im")).not.toThrow()
          },
          Decided: ({ subject: decidedSubject }) => {
            expect(knownSubjects).toContain(decidedSubject)
          },
          HeldUntil: ({ subject: heldSubject, after, before }) => {
            expect(knownSubjects).toContain(heldSubject)
            expect(after).toBeLessThanOrEqual(before)
          },
          NoUnknownSubjects: ({ allowed }) => {
            expect(allowed.length).toBeGreaterThan(0)
          }
        })
      }
    }
  })

  it.live("declares every shipped signal guide in package.json and resolves every scenario signal kind", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const packagesRoot = fileURLToPath(new URL("../../packages", import.meta.url))
      const packageDirs = yield* fs.readDirectory(packagesRoot)

      const packagePaths = [
        Skill.directory,
        ...packageDirs.map((dir) => path.join(packagesRoot, dir, "package.json"))
      ]

      const guides = yield* Declaration.guides(packagePaths)
      const declaredFiles = new Set(guides.map((guide) => guide.file))

      for (const guide of guides) {
        expect(yield* fs.exists(guide.file)).toBe(true)
      }

      for (const dir of packageDirs) {
        const signalsDir = path.join(packagesRoot, dir, "signals")

        if (!(yield* fs.exists(signalsDir))) continue

        const files = yield* fs.readDirectory(signalsDir)

        for (const file of files) {
          if (!file.endsWith(".md")) continue

          expect(declaredFiles.has(File.make(path.join(signalsDir, file)))).toBe(true)
        }
      }

      for (const scenario of RemindEval.scenarios) {
        if (!RemindEval.Mode.guards.Wake(scenario.mode)) continue

        for (const signal of scenario.mode.signals) {
          const resolved = Calibration.guideOf(guides, signal.kind)

          expect(Option.isSome(resolved)).toBe(true)
          expect(yield* fs.exists(Option.getOrThrow(resolved))).toBe(true)
        }
      }
    }).pipe(Effect.provide(NodeServices.layer)))
})
