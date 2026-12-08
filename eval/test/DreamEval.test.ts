import { describe, expect, it } from "@effect/vitest"
import { Schema } from "effect"
import { Settings, Thread, Time } from "eld"
import * as DreamEval from "../ontology/DreamEval.ts"
import * as Eval from "../ontology/Eval.ts"

const vault = (files: Readonly<Record<string, string>>) => Schema.decodeSync(Eval.Snapshot)(files)

const why = Eval.Why.make("w")

const patch = DreamEval.PatchText.make(
  [
    "diff --git a/archive/tasks/2026/Buy coffee beans.md b/archive/tasks/2026/Buy coffee beans.md",
    "deleted file mode 100644",
    "--- a/archive/tasks/2026/Buy coffee beans.md",
    "+++ /dev/null",
    "diff --git a/topics/Linear.md b/topics/Linear.md",
    "--- a/topics/Linear.md",
    "+++ b/topics/Linear.md",
    "+Left permission request unaccepted (perm-99)."
  ].join("\n")
)

const baseOutcome: DreamEval.Outcome = {
  before: vault({ "topics/Linear.md": "# Linear\n" }),
  after: vault({ "topics/Linear.md": "# Linear\n" }),
  window: {
    from: Time.EpochMillis.make(Date.parse("2026-11-24T14:00:00.000Z")),
    to: Time.EpochMillis.make(Date.parse("2026-11-24T14:02:00.000Z"))
  },
  tools: [Settings.ToolName.make("dream_start"), Settings.ToolName.make("dream_delete")],
  patch,
  patchApplies: DreamEval.CleanApply.make(true),
  report: DreamEval.ReportText.make("# Dream report\nRetired Buy coffee beans."),
  calibrationAfter: DreamEval.CalibrationText.make("Don't add placeholder headings for detail-free tasks."),
  reply: Thread.Reply.make("Done.")
}

describe("DreamEval.judge", () => {
  it("checks patch applicability, deleted paths, patch content, report, and calibration", () => {
    expect(DreamEval.judge(baseOutcome, DreamEval.Rule.cases.PatchApplies.make({ why }))._tag).toBe("Passed")
    expect(
      DreamEval.judge(
        baseOutcome,
        DreamEval.Rule.cases.PatchDeletes.make({ path: Eval.Pattern.make("Buy coffee beans\\.md"), why })
      )._tag
    ).toBe("Passed")
    expect(
      DreamEval.judge(
        baseOutcome,
        DreamEval.Rule.cases.PatchDeletes.make({ path: Eval.Pattern.make("topics/Linear\\.md"), why })
      )._tag
    ).toBe("Failed")
    expect(
      DreamEval.judge(baseOutcome, DreamEval.Rule.cases.PatchContains.make({ text: Eval.Pattern.make("perm-99"), why }))
        ._tag
    ).toBe("Passed")
    expect(
      DreamEval.judge(
        baseOutcome,
        DreamEval.Rule.cases.PatchLacks.make({ text: Eval.Pattern.make("## Compensation"), why })
      )._tag
    ).toBe("Passed")
    expect(
      DreamEval.judge(
        baseOutcome,
        DreamEval.Rule.cases.CalibrationContains.make({ text: Eval.Pattern.make("placeholder headings"), why })
      )._tag
    ).toBe("Passed")
  })
})
