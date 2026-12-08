import { describe, expect, it } from "@effect/vitest"
import { Schema } from "effect"
import { Settings, Thread, Time } from "eld"
import * as Eval from "../ontology/Eval.ts"
import * as GraphEval from "../ontology/GraphEval.ts"

const vault = (files: Readonly<Record<string, string>>) => Schema.decodeSync(Eval.Snapshot)(files)

const why = Eval.Why.make("w")

const outcome: GraphEval.Outcome = {
  before: vault({ "topics/Take-home exercise.md": "# Take-home exercise\n" }),
  after: vault({
    "topics/Take-home exercise.md": "# Take-home exercise\n",
    "topics/Hollow Knight.md": "---\ncreated: 2026-11-23 18:01\naliases: []\n---\nTags: [[gaming]]\n\n# Hollow Knight\n"
  }),
  window: {
    from: GraphEval.at,
    to: Time.EpochMillis.make(GraphEval.at + 60_000)
  },
  tools: [Settings.ToolName.make("read")],
  reply: Thread.Reply.make("You still need to update the scoring rubric before Thursday.")
}

describe("GraphEval.judge", () => {
  it("evaluates reply patterns and delegates vault checks", () => {
    expect(
      GraphEval.judge(
        outcome,
        GraphEval.Rule.cases.ReplyContains.make({ text: Eval.Pattern.make("scoring rubric"), why })
      )._tag
    ).toBe("Passed")
    expect(
      GraphEval.judge(
        outcome,
        GraphEval.Rule.cases.ReplyLacks.make({ text: Eval.Pattern.make("nothing open"), why })
      )._tag
    ).toBe("Passed")
    expect(
      GraphEval.judge(
        outcome,
        GraphEval.Rule.cases.Vault.make({
          check: Eval.Check.cases.Contains.make({
            path: Eval.Pattern.make("^topics/Hollow Knight\\.md$"),
            text: Eval.Pattern.make("\\[\\[gaming\\]\\]"),
            why
          })
        })
      )._tag
    ).toBe("Passed")
  })
})
