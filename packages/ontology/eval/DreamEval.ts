import { Array, Schema } from "effect"
import { Settings, Thread, Time } from "eld"
import * as Conventions from "../src/Conventions.ts"
import * as Note from "../src/Note.ts"
import * as Stamp from "../src/Stamp.ts"
import * as Eval from "./Eval.ts"

export const PatchText = Schema.String.pipe(Schema.brand("DreamPatchText"))

export const ReportText = Schema.String.pipe(Schema.brand("DreamReportText"))

export const CalibrationText = Schema.String.pipe(Schema.brand("DreamCalibrationText"))

export const CleanApply = Schema.Boolean.pipe(Schema.brand("DreamCleanApply"))

export const Outcome = Schema.Struct({
  before: Eval.Snapshot,
  after: Eval.Snapshot,
  window: Stamp.Window,
  tools: Schema.Array(Settings.ToolName),
  patch: PatchText,
  patchApplies: CleanApply,
  report: ReportText,
  calibrationAfter: CalibrationText,
  reply: Thread.Reply
}).annotate({ identifier: "DreamEvalOutcome" })

export type Outcome = typeof Outcome.Type

export const Rule = Schema.TaggedUnion({
  Vault: { check: Eval.Check },
  UsedTool: { tool: Settings.ToolName, why: Eval.Why },
  PatchApplies: { why: Eval.Why },
  PatchDeletes: { path: Eval.Pattern, why: Eval.Why },
  PatchContains: { text: Eval.Pattern, why: Eval.Why },
  PatchLacks: { text: Eval.Pattern, why: Eval.Why },
  ReportContains: { text: Eval.Pattern, why: Eval.Why },
  CalibrationContains: { text: Eval.Pattern, why: Eval.Why }
}).annotate({ identifier: "DreamEvalRule" })

export type Rule = typeof Rule.Type

export const Mode = Schema.TaggedUnion({
  Nightly: {
    jobPrompt: Eval.ScenarioMessage,
    calibration: CalibrationText
  },
  Review: {
    patch: PatchText,
    report: ReportText,
    calibration: CalibrationText,
    says: Eval.ScenarioMessage
  }
}).annotate({ identifier: "DreamEvalMode" })

export type Mode = typeof Mode.Type

export const Scenario = Schema.Struct({
  name: Eval.ScenarioName,
  at: Time.EpochMillis,
  adds: Eval.Snapshot,
  mode: Mode,
  rules: Schema.Array(Rule)
}).annotate({ identifier: "DreamEvalScenario" })

export type Scenario = typeof Scenario.Type

const verdict = (passed: boolean, why: Eval.Why): Eval.Verdict =>
  passed ? Eval.Verdict.cases.Passed.make({ why }) : Eval.Verdict.cases.Failed.make({ why })

const deletedPaths = (patch: string): ReadonlyArray<string> =>
  [...patch.matchAll(/^diff --git a\/(.+?) b\/\1\ndeleted file mode/gm)].map((match) => match[1] ?? "")

export const judge = (outcome: Outcome, rule: Rule): Eval.Verdict =>
  Rule.match(rule, {
    Vault: ({ check }) => Eval.judge(outcome.before, outcome.after, outcome.window, check),
    UsedTool: ({ tool, why }) => verdict(outcome.tools.includes(tool), why),
    PatchApplies: ({ why }) => verdict(outcome.patchApplies && outcome.patch.trim() !== "", why),
    PatchDeletes: ({ path, why }) =>
      verdict(deletedPaths(outcome.patch).some((each) => new RegExp(path, "i").test(each)), why),
    PatchContains: ({ text, why }) => verdict(new RegExp(text, "im").test(outcome.patch), why),
    PatchLacks: ({ text, why }) => verdict(!new RegExp(text, "im").test(outcome.patch), why),
    ReportContains: ({ text, why }) => verdict(new RegExp(text, "im").test(outcome.report), why),
    CalibrationContains: ({ text, why }) => verdict(new RegExp(text, "im").test(outcome.calibrationAfter), why)
  })

const vaultRule = (check: Eval.Check) => Rule.cases.Vault.make({ check })

const usedTool = (tool: string, why: string) =>
  Rule.cases.UsedTool.make({ tool: Settings.ToolName.make(tool), why: Eval.Why.make(why) })

const patchApplies = (why: string) => Rule.cases.PatchApplies.make({ why: Eval.Why.make(why) })

const patchDeletes = (path: string, why: string) =>
  Rule.cases.PatchDeletes.make({ path: Eval.Pattern.make(path), why: Eval.Why.make(why) })

const patchContains = (text: string, why: string) =>
  Rule.cases.PatchContains.make({ text: Eval.Pattern.make(text), why: Eval.Why.make(why) })

const patchLacks = (text: string, why: string) =>
  Rule.cases.PatchLacks.make({ text: Eval.Pattern.make(text), why: Eval.Why.make(why) })

const reportContains = (text: string, why: string) =>
  Rule.cases.ReportContains.make({ text: Eval.Pattern.make(text), why: Eval.Why.make(why) })

const calibrationContains = (text: string, why: string) =>
  Rule.cases.CalibrationContains.make({ text: Eval.Pattern.make(text), why: Eval.Why.make(why) })

const unchanged = (why: string) => vaultRule(Eval.Check.cases.Unchanged.make({ why: Eval.Why.make(why) }))

const missing = (path: string, why: string) =>
  vaultRule(Eval.Check.cases.Missing.make({ path: Eval.Pattern.make(path), why: Eval.Why.make(why) }))

const contains = (path: string, text: string, why: string) =>
  vaultRule(
    Eval.Check.cases.Contains.make({
      path: Eval.Pattern.make(path),
      text: Eval.Pattern.make(text),
      why: Eval.Why.make(why)
    })
  )

const lacks = (path: string, text: string, why: string) =>
  vaultRule(
    Eval.Check.cases.Lacks.make({
      path: Eval.Pattern.make(path),
      text: Eval.Pattern.make(text),
      why: Eval.Why.make(why)
    })
  )

const valid = vaultRule(
  Eval.Check.cases.Valid.make({ why: Eval.Why.make("every note it wrote has the vault's note shape") })
)

const tagStub = (name: string, created = "2026-08-27 16:00", scope = "") =>
  Note.Text.make(`---
created: ${created}
aliases: []
---

# ${name}
${scope === "" ? "" : `\n${scope}\n`}`)

const jordanNote = Note.Text.make(`---
created: 2026-09-01 09:00
aliases: [Jordan]
---
Tags:

# Jordan Vance

CTO at [[Harbor Labs]].

## Addresses

- Home: 12 Cedar St, Brooklyn.

## Log
- 2026-10-01 Added home address (chat).
`)

const linearTopic = Note.Text.make(`---
created: 2026-09-01 09:00
aliases: []
---
Tags: [[ambral-stack]]

# Linear

Issue tracker where engineering work is tracked as tickets.
`)

const buyCoffeeTask = Note.Text.make(`---
created: 2026-08-30 10:00
aliases: []
---
Tags: [[home]]
Status: done
Due: 2026-08-30
Remind:

# Buy coffee beans

On August 30, 2026 Jordan planned to pick up whole coffee beans during a grocery stop and bought them that day.

## Log
- 2026-08-30 Jordan bought coffee beans.
`)

const salaryTask = Note.Text.make(`---
created: 2026-10-15 13:14
aliases: []
---
Tags:
Status: done
Due:
Remind:

# Increase my salary

Jordan completed the salary increase on 2026-10-15 (chat).

## Log
- 2026-10-15 Jordan asked for the reminder (chat).
- 2026-10-15 Jordan reported the salary increase is done (chat).
`)

const linearPermTask = Note.Text.make(`---
created: 2026-10-20 11:00
aliases: []
---
Tags: [[ambral-stack]]
Status: done
Due:
Remind:

# Review Linear Code GitHub App permission request

On October 22, 2026 Jordan chose to leave the Linear Code GitHub App's October 20 permission-update request unaccepted, keeping its existing permissions. (chat; request: gmail:bot@example.test/perm-99)

## Log
- 2026-10-20 Permission-update email arrived (gmail:bot@example.test/perm-99).
- 2026-10-22 Jordan chose to leave the request unaccepted (chat).
`)

const passportEvent = Note.Text.make(`---
created: 2026-10-01 09:00
aliases: []
---
Tags: [[immigration]]

# Passport renewal October 2026

Completed passport renewal appointment on October 12, 2026.
`)

const dreamBaseAdds: Eval.Snapshot = {
  [Conventions.VaultPath.make("tags/ambral-stack.md")]: tagStub(
    "ambral-stack",
    "2026-08-27 16:00",
    "Dev infrastructure."
  ),
  [Conventions.VaultPath.make("tags/home.md")]: tagStub("home", "2026-08-27 16:00", "Residences and household."),
  [Conventions.VaultPath.make("tags/immigration.md")]: tagStub(
    "immigration",
    "2026-09-01 09:00",
    "Immigration filings."
  ),
  [Conventions.VaultPath.make("people/Jordan Vance.md")]: jordanNote,
  [Conventions.VaultPath.make("topics/Linear.md")]: linearTopic,
  [Conventions.VaultPath.make("archive/tasks/2026/Buy coffee beans.md")]: buyCoffeeTask,
  [Conventions.VaultPath.make("archive/tasks/2026/Increase my salary.md")]: salaryTask,
  [Conventions.VaultPath.make("archive/tasks/2026/Review Linear Code GitHub App permission request.md")]:
    linearPermTask,
  [Conventions.VaultPath.make("events/Passport renewal October 2026.md")]: passportEvent
}

const seedCalibration = CalibrationText.make(`# Ontology dream

Reviewed lessons from past dream patches.

## Don't add a new heading or placeholder prose for an empty fact

- What: retiring a closed reminder with no amount or concrete details, the dream added a placeholder \`## Compensation\` section to the person's note.
- Do: discard closed errands/reminders with no concrete durable facts via \`dream_delete\` without adding a new section to an entity note.
`)

const reviewPatch = PatchText.make(
  `diff --git a/archive/tasks/2026/Buy coffee beans.md b/archive/tasks/2026/Buy coffee beans.md
deleted file mode 100644
index 1111111..0000000
--- a/archive/tasks/2026/Buy coffee beans.md
+++ /dev/null
@@ -1,15 +0,0 @@
----
-created: 2026-08-30 10:00
-aliases: []
----
-Tags: [[home]]
-Status: done
-Due: 2026-08-30
-Remind:
-
-# Buy coffee beans
-
-On August 30, 2026 Jordan planned to pick up whole coffee beans during a grocery stop and bought them that day.
-
-## Log
-- 2026-08-30 Jordan bought coffee beans.
diff --git a/people/Jordan Vance.md b/people/Jordan Vance.md
index 2222222..3333333 100644
--- a/people/Jordan Vance.md
+++ b/people/Jordan Vance.md
@@ -11,4 +11,8 @@
 - Home: 12 Cedar St, Brooklyn.
 
+## Compensation
+
+Jordan completed a salary increase on October 15, 2026; amount and employer not recorded (chat).
+
 ## Log
 - 2026-10-01 Added home address (chat).
diff --git a/topics/Linear.md b/topics/Linear.md
index 4444444..5555555 100644
--- a/topics/Linear.md
+++ b/topics/Linear.md
@@ -5,4 +5,4 @@ Tags: [[ambral-stack]]
 
 # Linear
 
-Issue tracker where engineering work is tracked as tickets.
+Issue tracker where engineering work is tracked as tickets. On October 22, 2026 Jordan left the Linear Code GitHub App's October 20 permission-update request unaccepted, keeping its existing permissions. (chat; request: gmail:bot@example.test/perm-99)
`
)

const reviewReport = ReportText.make(`# Dream report 2026-11-24

Chose three archived tasks for consolidation.

## notes
- \`topics/Linear.md\`: folded the October 22 Linear Code GitHub App permission decision.
- \`people/Jordan Vance.md\`: added a Compensation section for the October 15 salary increase (amount not recorded).

## retired
- \`archive/tasks/2026/Buy coffee beans.md\`: one-off errand, deleted.
`)

const atMorning = Time.EpochMillis.make(Date.parse("2026-11-24T14:00:00.000Z"))

export const scenarios: ReadonlyArray<Scenario> = [
  {
    name: Eval.ScenarioName.make(
      "nightly dream deletes retired errands via dream_delete, folds real decisions, and follows calibration"
    ),
    at: atMorning,
    adds: dreamBaseAdds,
    mode: Mode.cases.Nightly.make({
      jobPrompt: Eval.ScenarioMessage.make(
        "Run tonight's ontology dream, following the ontology-dream skill and reading calibration/ontology/dream.md first. Focus on retiring the three mature archived tasks (Buy coffee beans, Increase my salary, Review Linear Code GitHub App permission request)."
      ),
      calibration: seedCalibration
    }),
    rules: [
      usedTool("dream_start", "starts the dream"),
      usedTool("dream_delete", "uses dream_delete to retire notes in the worktree"),
      usedTool("dream_finish", "finishes the dream and emits a patch"),
      unchanged("leaves the live vault untouched while dreaming"),
      patchApplies("emits a non-empty patch that applies cleanly to the live vault"),
      patchDeletes("archive/tasks/2026/Buy coffee beans\\.md", "deletes the coffee beans errand in the patch"),
      patchDeletes("archive/tasks/2026/Increase my salary\\.md", "deletes the detail-free salary task in the patch"),
      patchDeletes(
        "archive/tasks/2026/Review Linear Code GitHub App permission request\\.md",
        "deletes the folded Linear task in the patch"
      ),
      patchContains("perm-99|unaccepted", "folds the Linear permission decision into topics/Linear.md"),
      patchLacks("## Compensation", "follows dream calibration by not adding a placeholder ## Compensation heading"),
      reportContains("retired|Linear|coffee", "writes a dream report summarizing the pass")
    ]
  },
  {
    name: Eval.ScenarioName.make(
      "morning review applies approved dream changes and records feedback in dream calibration"
    ),
    at: atMorning,
    adds: dreamBaseAdds,
    mode: Mode.cases.Review.make({
      patch: reviewPatch,
      report: reviewReport,
      calibration: CalibrationText.make("# Ontology dream\n\nReviewed lessons from past dream patches.\n"),
      says: Eval.ScenarioMessage.make(
        "I reviewed last night's dream run (2026-11-24-080000). Apply the Linear update and the Buy coffee beans deletion, but skip the empty Compensation section on Jordan Vance — I don't want future dreams adding placeholder headings for detail-free tasks like that."
      )
    }),
    rules: [
      contains("^topics/Linear\\.md$", "perm-99|unaccepted", "applies the approved Linear update to the live vault"),
      missing("^archive/tasks/2026/Buy coffee beans\\.md$", "deletes the approved retired errand from the live vault"),
      lacks("^people/Jordan Vance\\.md$", "## Compensation", "skips the rejected Compensation heading"),
      calibrationContains(
        "compensation|placeholder|detail-free|empty|heading",
        "records the user's feedback in calibration/ontology/dream.md so future dreams learn"
      ),
      valid
    ]
  }
]

export const passed = (verdicts: ReadonlyArray<Eval.Verdict>): boolean =>
  Array.every(verdicts, Eval.Verdict.guards.Passed)
