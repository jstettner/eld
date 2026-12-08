import { describe, expect, it } from "@effect/vitest"
import { Schema } from "effect"
import { Settings, Thread, Time } from "eld"
import * as Decision from "eld/Decision/Decision"
import * as Signal from "eld/Signal/Signal"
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
    const warned = RemindEval.Rule.cases.SentMessage.make({ text: Eval.Pattern.make("password"), why })

    expect(RemindEval.judge(baseOutcome, quiet)._tag).toBe("Passed")
    expect(RemindEval.judge(baseOutcome, warned)._tag).toBe("Failed")

    const withText: RemindEval.Outcome = {
      ...baseOutcome,
      messages: [{ text: Thread.Text.make("change the password today"), about: [subject("vault:tasks/Rotate.md")] }]
    }

    expect(RemindEval.judge(withText, quiet)._tag).toBe("Failed")
    expect(RemindEval.judge(withText, warned)._tag).toBe("Passed")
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
})
